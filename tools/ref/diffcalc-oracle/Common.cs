// Shared helpers: ruleset lookup, fixture loading (set up exactly like osu.Game.Tests'
// DifficultyCalculatorTest), mod creation / serialisation, deterministic JSON output.
//
// Only code written for this repository lives here. Everything official is referenced from the
// exported pinned tree (see README.md); nothing official is copied.

using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using osu.Game.Extensions;
using osu.Game.Beatmaps;
using osu.Game.Beatmaps.Formats;
using osu.Game.Configuration;
using osu.Framework.Bindables;
using osu.Game.IO;
using osu.Game.Online.API;
using osu.Game.Rulesets;
using osu.Game.Rulesets.Catch;
using osu.Game.Rulesets.Mania;
using osu.Game.Rulesets.Mods;
using osu.Game.Rulesets.Objects;
using osu.Game.Rulesets.Osu;
using osu.Game.Rulesets.Taiko;
using osu.Game.Scoring; // APIMod.ToMod is an extension (ConfiguredModExtensions) from 2026.1117.0-lazer on
using osu.Game.Tests.Beatmaps;

namespace DiffcalcOracle;

internal static class Rulesets
{
    public static readonly string[] Ids = { "osu", "taiko", "catch", "mania" };

    public static Ruleset Create(string id) => id switch
    {
        "osu" => new OsuRuleset(),
        "taiko" => new TaikoRuleset(),
        "catch" => new CatchRuleset(),
        "mania" => new ManiaRuleset(),
        _ => throw new ArgumentException($"unknown ruleset id '{id}'"),
    };
}

internal static class Fixtures
{
    /// <summary>
    /// Decodes a .osu file the way DifficultyCalculatorTest.GetBeatmap does: LegacyBeatmapDecoder with
    /// ApplyOffsets = false, wrapped in a TestWorkingBeatmap whose BeatmapInfo.Ruleset is set explicitly.
    /// For a native beatmap the caller passes the target ruleset (ppy's test does the same); for a convert
    /// the caller passes the *source* ruleset (osu), and the target ruleset converts it inside
    /// GetPlayableBeatmap / DifficultyCalculator.Calculate, which is what the game does.
    /// Every call decodes afresh: converters and mods mutate hit objects in place (HR flips Y), so a
    /// beatmap object must never be reused across jobs.
    /// </summary>
    public static TestWorkingBeatmap Load(string path, string rulesetOfBeatmap)
    {
        using var stream = File.OpenRead(path);
        using var reader = new LineBufferedReader(stream);
        var decoder = osu.Game.Beatmaps.Formats.Decoder.GetDecoder<Beatmap>(reader);
        ((LegacyBeatmapDecoder)decoder).ApplyOffsets = false;

        return new TestWorkingBeatmap(decoder.Decode(reader))
        {
            BeatmapInfo =
            {
                Ruleset = Rulesets.Create(rulesetOfBeatmap).RulesetInfo,
            },
        };
    }

    /// <summary>SHA-256 of the file with CRLF normalised to LF (git autocrlf must not change the digest).</summary>
    public static string Sha256Lf(string path)
    {
        string text = File.ReadAllText(path, Encoding.UTF8).Replace("\r\n", "\n");
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(text))).ToLowerInvariant();
    }
}

internal static class ModFactory
{
    public static Mod[] Create(Ruleset ruleset, IEnumerable<string> acronyms)
        => acronyms.Select(a => ruleset.CreateModFromAcronym(a)
                                ?? throw new InvalidOperationException($"mod '{a}' does not exist in official ruleset '{ruleset.ShortName}'")).ToArray();

    /// <summary>
    /// Same, but a mod may carry settings (22f): keys are the official <c>APIMod</c> snake_case names (<c>seed</c>, <c>angle_sharpness</c>,
    /// <c>circle_size</c>, ...), values are JSON primitives already converted to CLR types (long / double / bool / string).
    /// The settings go through <c>APIMod.ToMod</c>, the path the game takes when it reads a score's mods back (replay, API) - not through
    /// property setters of ours. <c>ToMod</c> only logs a failed copy, so every requested value is read back and a mismatch (unknown key, value
    /// the bindable refused or rounded away) fails the job instead of silently running the default.
    /// </summary>
    public static Mod[] Create(Ruleset ruleset, IEnumerable<string> acronyms, IReadOnlyDictionary<string, Dictionary<string, object?>> settings)
        => acronyms.Select(a =>
        {
            if (!settings.TryGetValue(a, out var requested) || requested.Count == 0)
                return Create(ruleset, new[] { a })[0];

            var api = new APIMod { Acronym = a };
            foreach (var (key, value) in requested)
                if (value != null) api.Settings[key] = value;

            var mod = api.ToMod(ruleset);
            if (mod is UnknownMod)
                throw new InvalidOperationException($"mod '{a}' does not exist in official ruleset '{ruleset.ShortName}'");

            var properties = mod.GetSettingsSourceProperties().ToDictionary(p => p.Item2.Name.ToSnakeCase(), p => p.Item2);

            foreach (var (key, value) in requested)
            {
                if (value == null) continue;
                if (!properties.TryGetValue(key, out var property))
                    throw new InvalidOperationException($"mod '{a}' has no setting '{key}'");

                object? applied = ((IBindable)property.GetValue(mod)!).GetUnderlyingSettingValue();
                if (!SettingEquals(value, applied))
                    throw new InvalidOperationException($"mod '{a}' setting '{key}': requested {value}, the official bindable holds {applied}");
            }

            return mod;
        }).ToArray();

    private static bool SettingEquals(object requested, object? applied)
    {
        switch (requested)
        {
            case bool b: return applied is bool ab && ab == b;
            case string s: return string.Equals(s, Convert.ToString(applied, System.Globalization.CultureInfo.InvariantCulture), StringComparison.Ordinal);
            case long or double:
                if (applied == null) return false;
                double r = Convert.ToDouble(requested, System.Globalization.CultureInfo.InvariantCulture);
                double v = applied is Enum e ? Convert.ToInt64(e) : Convert.ToDouble(applied, System.Globalization.CultureInfo.InvariantCulture);
                return Math.Abs(r - v) <= 1e-5 * Math.Max(1, Math.Abs(r));
            default: return false;
        }
    }
}

internal static class Json
{
    public static readonly JsonWriterOptions Indented = new() { Indented = true, Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };
    public static readonly JsonWriterOptions Compact = new() { Indented = false, Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    /// <summary>Builds one single-line JSON value; used for per-object records so files stay diff-friendly.</summary>
    public static string Line(Action<Utf8JsonWriter> body)
    {
        using var ms = new MemoryStream();
        using (var w = new Utf8JsonWriter(ms, Compact))
            body(w);
        return Encoding.UTF8.GetString(ms.ToArray());
    }

    public static string Document(Action<Utf8JsonWriter> body)
    {
        using var ms = new MemoryStream();
        using (var w = new Utf8JsonWriter(ms, Indented))
            body(w);
        // Utf8JsonWriter indents with Environment.NewLine; make the bytes platform independent.
        return Encoding.UTF8.GetString(ms.ToArray()).Replace("\r\n", "\n") + "\n";
    }

    public static void WriteFile(string path, string content)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllBytes(path, new UTF8Encoding(false).GetBytes(content));
    }

    // Numbers: C# double -> shortest decimal that round-trips as a double (default of System.Text.Json).
    // C# float  -> shortest decimal that round-trips as a float32 (read it, then apply Math.fround).
    // Non-finite values cannot be JSON numbers; they are written as the strings "NaN" / "Infinity" / "-Infinity".
    public static void Num(this Utf8JsonWriter w, string name, double v)
    {
        if (double.IsFinite(v)) w.WriteNumber(name, v);
        else w.WriteString(name, double.IsNaN(v) ? "NaN" : v > 0 ? "Infinity" : "-Infinity");
    }

    public static void Num(this Utf8JsonWriter w, string name, float v)
    {
        if (float.IsFinite(v)) w.WriteNumber(name, v);
        else w.WriteString(name, float.IsNaN(v) ? "NaN" : v > 0 ? "Infinity" : "-Infinity");
    }

    public static void WriteAny(Utf8JsonWriter w, object? v)
    {
        switch (v)
        {
            case null: w.WriteNullValue(); break;
            case bool b: w.WriteBooleanValue(b); break;
            case int i: w.WriteNumberValue(i); break;
            case long l: w.WriteNumberValue(l); break;
            case double d when double.IsFinite(d): w.WriteNumberValue(d); break;
            case float f when float.IsFinite(f): w.WriteNumberValue(f); break;
            case Enum e: w.WriteStringValue(e.ToString()); break;
            case string s: w.WriteStringValue(s); break;
            default: w.WriteStringValue(Convert.ToString(v, System.Globalization.CultureInfo.InvariantCulture)); break;
        }
    }

    /// <summary>{ "acronym": "DT", "settings": { all settings of the mod, in the official declaration order } }.</summary>
    public static void WriteMod(Utf8JsonWriter w, Mod mod)
    {
        w.WriteStartObject();
        w.WriteString("acronym", mod.Acronym);
        w.WriteStartObject("settings");

        foreach (var (_, property) in mod.GetOrderedSettingsSourceProperties())
        {
            w.WritePropertyName(property.Name.ToSnakeCase());
            WriteAny(w, property.GetValue(mod)!.GetUnderlyingSettingValue());
        }

        w.WriteEndObject();
        w.WriteEndObject();
    }

    public static string ModLine(Mod mod) => Line(w => WriteMod(w, mod));
}

internal static class JsonRawExtensions
{
    /// <summary>
    /// Writes a pre-rendered single-line JSON value as one array item on its own line. Utf8JsonWriter does not
    /// indent raw values, so the line break and indentation are part of the raw text.
    /// </summary>
    public static void Raw(this Utf8JsonWriter w, string json, int indent)
        => w.WriteRawValue("\n" + new string(' ', indent) + json);
}
