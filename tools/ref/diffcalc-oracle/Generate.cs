// Generation: official star ratings with mods, and playable-beatmap summaries from
// WorkingBeatmap.GetPlayableBeatmap(targetRuleset, mods) (the same call DifficultyCalculator.Calculate
// makes, and the order of operations the game uses: convert, IApplicableAfterBeatmapConversion,
// IApplicableToDifficulty, processor PreProcess, ApplyDefaults, IApplicableToHitObject, PostProcess,
// IApplicableToBeatmap).

using System.Text.Json;
using osu.Game.Beatmaps;
using osu.Game.Configuration;
using osu.Game.Extensions;
using osu.Game.Rulesets;
using osu.Game.Rulesets.Catch.Objects;
using osu.Game.Rulesets.Mania.Beatmaps;
using osu.Game.Rulesets.Mania.Objects;
using osu.Game.Rulesets.Mods;
using osu.Game.Rulesets.Objects;
using osu.Game.Rulesets.Objects.Types;
using osu.Game.Rulesets.Osu.Mods;
using osu.Game.Rulesets.Osu.Objects;
using osu.Game.Rulesets.Osu.UI;
using osu.Game.Rulesets.Taiko.Objects;

namespace DiffcalcOracle;

internal sealed class Job
{
    public string Fixture { get; init; } = "";
    public string Source { get; init; } = "";
    public string Target { get; init; } = "";
    public string[] Mods { get; init; } = Array.Empty<string>();

    /// <summary>
    /// 22f: per-mod settings, keyed by acronym (official APIMod snake_case setting names). Empty for every job of the default job list,
    /// where <c>mods</c> is a plain array of acronyms. A job list may also write a mod as <c>{ "acronym": "RD", "settings": { "seed": 1 } }</c>.
    /// </summary>
    public Dictionary<string, Dictionary<string, object?>> Settings { get; init; } = new();
}

internal sealed class JobFile
{
    public List<Job> Difficulty { get; init; } = new();
    public Dictionary<string, List<Job>> Playable { get; init; } = new();
}

internal static class Generate
{
    /// <summary>
    /// 22f: write the extra per-object fields of the mod-settings profile (osu: stacked position, slider control points and nested positions;
    /// taiko: hit samples; catch: hyper dash target). False for the default job list, whose output stays byte-identical.
    /// </summary>
    public static bool Extended;

    public static JobFile ReadJobs(string path)
    {
        using var doc = JsonDocument.Parse(File.ReadAllText(path));
        var root = doc.RootElement;

        static string ModAcronym(JsonElement m) => m.ValueKind == JsonValueKind.String ? m.GetString()! : m.GetProperty("acronym").GetString()!;

        static object? Primitive(JsonElement v) => v.ValueKind switch
        {
            JsonValueKind.True => true,
            JsonValueKind.False => false,
            JsonValueKind.Null => null,
            JsonValueKind.String => v.GetString(),
            JsonValueKind.Number => v.TryGetInt64(out long l) ? l : v.GetDouble(),
            _ => throw new InvalidOperationException($"mod setting values must be JSON primitives, got {v.ValueKind}"),
        };

        static Dictionary<string, Dictionary<string, object?>> ModSettings(JsonElement mods)
        {
            var result = new Dictionary<string, Dictionary<string, object?>>();

            foreach (var m in mods.EnumerateArray())
            {
                if (m.ValueKind != JsonValueKind.Object || !m.TryGetProperty("settings", out var s))
                    continue;

                result[ModAcronym(m)] = s.EnumerateObject().ToDictionary(p => p.Name, p => Primitive(p.Value));
            }

            return result;
        }

        Job ReadJob(JsonElement e) => new()
        {
            Fixture = e.GetProperty("fixture").GetString()!,
            Source = e.GetProperty("source").GetString()!,
            Target = e.GetProperty("target").GetString()!,
            Mods = e.GetProperty("mods").EnumerateArray().Select(ModAcronym).ToArray(),
            Settings = ModSettings(e.GetProperty("mods")),
        };

        var file = new JobFile();
        foreach (var e in root.GetProperty("difficulty").EnumerateArray()) file.Difficulty.Add(ReadJob(e));
        foreach (var p in root.GetProperty("playable").EnumerateObject())
            file.Playable[p.Name] = p.Value.EnumerateArray().Select(ReadJob).ToList();
        return file;
    }

    /// <summary>
    /// Why the official version this oracle is compiled from cannot run the job, or null if it can: a mod acronym its target ruleset does
    /// not have, or a setting the official mod does not have. The job lists come from the product's catalogue, which may already offer a mod
    /// or a setting that a later official release added; such a job is skipped (listed under <c>skipped</c> in the output), not failed.
    /// A setting value the official bindable refuses is still a failure (<see cref="ModFactory"/>).
    /// </summary>
    public static string? Unsupported(Job job)
    {
        var ruleset = Rulesets.Create(job.Target);

        foreach (string acronym in job.Mods)
        {
            var mod = ruleset.CreateModFromAcronym(acronym);
            if (mod == null)
                return $"mod '{acronym}' does not exist in official ruleset '{ruleset.ShortName}'";

            if (!job.Settings.TryGetValue(acronym, out var requested))
                continue;

            var keys = mod.GetSettingsSourceProperties().Select(p => p.Item2.Name.ToSnakeCase()).ToHashSet();
            foreach (string key in requested.Keys)
            {
                if (!keys.Contains(key))
                    return $"mod '{acronym}' has no setting '{key}' in official ruleset '{ruleset.ShortName}'";
            }
        }

        return null;
    }

    public static void WriteSkipped(Utf8JsonWriter w, IEnumerable<(Job Job, string Reason)> skipped)
    {
        w.WriteStartArray("skipped");
        foreach (var (job, reason) in skipped)
        {
            w.Raw(Json.Line(l =>
            {
                l.WriteStartObject();
                l.WriteString("fixture", job.Fixture);
                l.WriteString("sourceRuleset", job.Source);
                l.WriteString("targetRuleset", job.Target);
                l.WriteStartArray("mods");
                foreach (string a in job.Mods) l.WriteStringValue(a);
                l.WriteEndArray();
                l.WriteString("reason", reason);
                l.WriteEndObject();
            }), 4);
        }
        w.WriteEndArray();
    }

    /// <summary>Every mod acronym the official rulesets offer at the compiled version (the oracle's coverage test only requires these).</summary>
    public static void WriteOfficialMods(Utf8JsonWriter w)
    {
        w.WriteStartObject("officialMods");
        foreach (string id in Rulesets.Ids)
        {
            w.WriteStartArray(id);
            foreach (string acronym in Rulesets.Create(id).CreateAllMods().Select(m => m.Acronym).Distinct().OrderBy(a => a, StringComparer.Ordinal))
                w.WriteStringValue(acronym);
            w.WriteEndArray();
        }
        w.WriteEndObject();
    }

    private static void WriteJobHead(Utf8JsonWriter w, Job job, Mod[] mods)
    {
        w.WriteString("fixture", job.Fixture);
        w.WriteString("sourceRuleset", job.Source);
        w.WriteString("targetRuleset", job.Target);
        w.WriteStartArray("mods");
        foreach (var m in mods) Json.WriteMod(w, m);
        w.WriteEndArray();
    }

    private static string ErrorText(Exception e)
    {
        while (e.InnerException != null) e = e.InnerException;
        return e.GetType().Name + ": " + e.Message;
    }

    // ---------------------------------------------------------------- difficulty

    public static (string Entry, bool Failed) DifficultyEntry(string repoRoot, Job job)
    {
        var target = Rulesets.Create(job.Target);
        Mod[] mods;

        try
        {
            mods = ModFactory.Create(target, job.Mods);
        }
        catch (Exception e)
        {
            return (Json.Line(w =>
            {
                w.WriteStartObject();
                w.WriteString("fixture", job.Fixture);
                w.WriteString("sourceRuleset", job.Source);
                w.WriteString("targetRuleset", job.Target);
                w.WriteStartArray("mods");
                foreach (string a in job.Mods) w.WriteStringValue(a);
                w.WriteEndArray();
                w.WriteString("error", ErrorText(e));
                w.WriteEndObject();
            }), true);
        }

        try
        {
            var working = Fixtures.Load(Path.Combine(repoRoot, job.Fixture), job.Source);
            var calc = target.CreateDifficultyCalculator(working);
            var attributes = calc.Calculate(mods);

            return (Json.Line(w =>
            {
                w.WriteStartObject();
                WriteJobHead(w, job, mods);
                w.Num("starRating", attributes.StarRating);
                w.WriteNumber("maxCombo", attributes.MaxCombo);
                w.WriteNumber("difficultyCalculatorVersion", calc.Version);
                w.WriteEndObject();
            }), false);
        }
        catch (Exception e)
        {
            return (Json.Line(w =>
            {
                w.WriteStartObject();
                WriteJobHead(w, job, mods);
                w.WriteString("error", ErrorText(e));
                w.WriteEndObject();
            }), true);
        }
    }

    // ---------------------------------------------------------------- playable beatmap summaries

    private static void WriteDifficulty(Utf8JsonWriter w, IBeatmapDifficultyInfo d)
    {
        w.WriteStartObject("difficulty");
        w.Num("circleSize", d.CircleSize);
        w.Num("approachRate", d.ApproachRate);
        w.Num("overallDifficulty", d.OverallDifficulty);
        w.Num("drainRate", d.DrainRate);
        w.Num("sliderMultiplier", d.SliderMultiplier);
        w.Num("sliderTickRate", d.SliderTickRate);
        w.WriteEndObject();
    }

    /// <summary>A playable-beatmap job computed in memory; written afterwards so a failure never leaves a half-written entry.</summary>
    internal sealed class PlayableResult
    {
        public Job Job = null!;
        public Mod[] Mods = Array.Empty<Mod>();
        public IBeatmap? Playable;
        public List<string> Objects = new();
        public string? Error;
    }

    public static PlayableResult ComputePlayable(string repoRoot, Job job)
    {
        var result = new PlayableResult { Job = job };

        try
        {
            var target = Rulesets.Create(job.Target);
            result.Mods = job.Settings.Count > 0 ? ModFactory.Create(target, job.Mods, job.Settings) : ModFactory.Create(target, job.Mods);
            var working = Fixtures.Load(Path.Combine(repoRoot, job.Fixture), job.Source);

            // DifficultyCalculator deep-clones the mods before handing them to GetPlayableBeatmap; do the same.
            var playable = working.GetPlayableBeatmap(target.RulesetInfo, result.Mods.Select(m => m.DeepClone()).ToArray());

            foreach (var o in playable.HitObjects)
            {
                result.Objects.Add(job.Target switch
                {
                    "taiko" => Json.Line(w => TaikoObject(w, o)),
                    "catch" => Json.Line(w => CatchObject(w, o, true)),
                    "mania" => Json.Line(w => ManiaObject(w, o)),
                    "osu" => Json.Line(w => OsuObject(w, o)),
                    _ => throw new ArgumentException(job.Target),
                });
            }

            result.Playable = playable;
        }
        catch (Exception e)
        {
            result.Error = ErrorText(e);
        }

        return result;
    }

    public static void WritePlayable(Utf8JsonWriter w, PlayableResult r)
    {
        w.WriteStartObject();

        if (r.Error != null || r.Playable == null)
        {
            w.WriteString("fixture", r.Job.Fixture);
            w.WriteString("sourceRuleset", r.Job.Source);
            w.WriteString("targetRuleset", r.Job.Target);
            w.WriteStartArray("mods");
            foreach (string a in r.Job.Mods) w.WriteStringValue(a);
            w.WriteEndArray();
            w.WriteString("error", r.Error ?? "unknown");
            w.WriteEndObject();
            return;
        }

        WriteJobHead(w, r.Job, r.Mods);
        WriteDifficulty(w, r.Playable.Difficulty);

        if (r.Playable is ManiaBeatmap mb)
        {
            w.WriteNumber("columns", mb.TotalColumns);
            w.WriteNumber("stages", mb.Stages.Count);
        }

        w.WriteNumber("objectCount", r.Objects.Count);
        w.WriteStartArray("objects");
        foreach (string o in r.Objects) w.Raw(o, 8);
        w.WriteEndArray();
        w.WriteEndObject();
    }

    private static void Common(Utf8JsonWriter w, HitObject o)
    {
        w.WriteString("type", o.GetType().Name);
        w.Num("startTime", o.StartTime);
        w.Num("endTime", o.GetEndTime());
    }

    private static void TaikoObject(Utf8JsonWriter w, HitObject o)
    {
        w.WriteStartObject();
        Common(w, o);

        switch (o)
        {
            case Hit h:
                w.WriteString("hitType", h.Type.ToString());
                w.WriteBoolean("strong", h.IsStrong);

                // 22f: hit samples by name. A Centre/Rim change also changes the samples (Hit.cs updateSamplesFromType), which RD relies on.
                if (Extended)
                {
                    w.WriteStartArray("samples");
                    foreach (var sample in h.Samples) w.WriteStringValue(sample.Name);
                    w.WriteEndArray();
                }
                break;

            case DrumRoll d:
                w.WriteBoolean("strong", d.IsStrong);
                w.Num("velocity", d.Velocity);
                w.WriteNumber("ticks", d.NestedHitObjects.OfType<DrumRollTick>().Count());
                w.WriteNumber("nested", d.NestedHitObjects.Count);
                break;

            case Swell s:
                w.WriteNumber("requiredHits", s.RequiredHits);
                break;
        }

        w.WriteEndObject();
    }

    private static void CatchObject(Utf8JsonWriter w, HitObject o, bool withNested)
    {
        w.WriteStartObject();
        Common(w, o);

        if (o is CatchHitObject c)
        {
            w.Num("x", c.EffectiveX);
            w.Num("originalX", c.OriginalX);
            w.Num("xOffset", c.XOffset);
        }

        if (o is PalpableCatchHitObject p)
        {
            w.WriteBoolean("hyperDash", p.HyperDash);

            // 22f: where the object's hyper dash points to (a mirror moves the target with the object).
            if (Extended)
            {
                if (p.HyperDashTarget is { } target)
                {
                    w.WriteStartObject("hyperDashTarget");
                    w.Num("x", target.EffectiveX);
                    w.Num("startTime", target.StartTime);
                    w.WriteEndObject();
                }
                else
                    w.WriteNull("hyperDashTarget");
            }
        }

        if (withNested && (o is JuiceStream || o is BananaShower))
        {
            w.WriteStartArray("nested");
            foreach (var n in o.NestedHitObjects)
                w.WriteRawValue(Json.Line(nw => CatchObject(nw, n, false)));
            w.WriteEndArray();
        }

        w.WriteEndObject();
    }

    private static void ManiaObject(Utf8JsonWriter w, HitObject o)
    {
        w.WriteStartObject();
        Common(w, o);
        if (o is ManiaHitObject m)
            w.WriteNumber("column", m.Column);
        w.WriteEndObject();
    }

    private static void OsuObject(Utf8JsonWriter w, HitObject o)
    {
        w.WriteStartObject();
        Common(w, o);

        if (o is OsuHitObject h)
        {
            w.Num("x", h.Position.X);
            w.Num("y", h.Position.Y);
            w.WriteNumber("stackHeight", h.StackHeight);
            w.Num("radius", h.Radius);

            if (o is Slider)
            {
                w.Num("endX", h.EndPosition.X);
                w.Num("endY", h.EndPosition.Y);
            }

            if (Extended)
                OsuExtended(w, h);
        }

        w.WriteEndObject();
    }

    /// <summary>
    /// 22f fields (only with <see cref="Extended"/>): what an RD / MR / DA comparison needs beyond the position. <c>stackedX/Y</c> =
    /// <c>StackedPosition</c> (computed on read from <c>Position</c> and <c>StackHeight</c>, so it shows whether the stack offset follows a
    /// moved object); a slider's control points (the path RD rotates and flips) and every nested object's position (what must follow the path).
    /// </summary>
    private static void OsuExtended(Utf8JsonWriter w, OsuHitObject h)
    {
        w.Num("stackedX", h.StackedPosition.X);
        w.Num("stackedY", h.StackedPosition.Y);
        w.Num("scale", h.Scale);
        w.Num("timePreempt", h.TimePreempt);
        w.WriteBoolean("newCombo", h.NewCombo);
        w.WriteNumber("indexInCurrentCombo", h.IndexInCurrentCombo);

        if (h is not Slider s)
            return;

        w.WriteNumber("repeatCount", s.RepeatCount);
        w.Num("distance", s.Path.Distance);

        if (s.Path.ExpectedDistance.Value is double expected) w.Num("expectedDistance", expected);
        else w.WriteNull("expectedDistance");

        w.WriteStartArray("controlPoints");
        foreach (var p in s.Path.ControlPoints)
        {
            w.WriteStartObject();
            w.Num("x", p.Position.X);
            w.Num("y", p.Position.Y);

            if (p.Type is { } t)
            {
                w.WriteString("type", t.Type.ToString());
                if (t.Degree is int degree) w.WriteNumber("degree", degree);
            }
            else
                w.WriteNull("type");

            w.WriteEndObject();
        }
        w.WriteEndArray();

        w.WriteStartArray("nested");
        foreach (var n in s.NestedHitObjects)
        {
            if (n is not OsuHitObject nested)
                continue;

            w.WriteStartObject();
            w.WriteString("type", n.GetType().Name);
            w.Num("startTime", n.StartTime);
            w.Num("x", nested.Position.X);
            w.Num("y", nested.Position.Y);
            w.Num("stackedX", nested.StackedPosition.X);
            w.Num("stackedY", nested.StackedPosition.Y);
            w.WriteNumber("stackHeight", nested.StackHeight);

            // Where on the path the nested object sits (0..1): its position is Position + Path.PositionAt(PathProgress).
            switch (n)
            {
                case SliderTick tick: w.Num("pathProgress", tick.PathProgress); break;
                case SliderRepeat repeat: w.Num("pathProgress", repeat.PathProgress); break;
            }

            w.WriteEndObject();
        }
        w.WriteEndArray();
    }

    /// <summary>
    /// 22f: constants of the official code that the comparison needs and that are private or computed: <c>OsuModRandom.playfield_diagonal</c>
    /// (read by reflection, so it is the value the mod really uses; <c>BASE_SIZE.LengthFast</c>, not 640) next to the exact lengths.
    /// </summary>
    public static void OsuConstants(Utf8JsonWriter w)
    {
        var field = typeof(OsuModRandom).GetField("playfield_diagonal", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static)
                    ?? throw new InvalidOperationException("OsuModRandom.playfield_diagonal not found");

        w.WriteStartObject("constants");
        w.Num("osuModRandomPlayfieldDiagonal", (float)field.GetValue(null)!);
        w.Num("osuPlayfieldBaseSizeLengthFast", OsuPlayfield.BASE_SIZE.LengthFast);
        w.Num("osuPlayfieldBaseSizeLength", OsuPlayfield.BASE_SIZE.Length);
        w.WriteEndObject();
    }
}
