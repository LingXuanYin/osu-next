// Generation: official star ratings with mods, and playable-beatmap summaries from
// WorkingBeatmap.GetPlayableBeatmap(targetRuleset, mods) (the same call DifficultyCalculator.Calculate
// makes, and the order of operations the game uses: convert, IApplicableAfterBeatmapConversion,
// IApplicableToDifficulty, processor PreProcess, ApplyDefaults, IApplicableToHitObject, PostProcess,
// IApplicableToBeatmap).

using System.Text.Json;
using osu.Game.Beatmaps;
using osu.Game.Rulesets;
using osu.Game.Rulesets.Catch.Objects;
using osu.Game.Rulesets.Mania.Beatmaps;
using osu.Game.Rulesets.Mania.Objects;
using osu.Game.Rulesets.Mods;
using osu.Game.Rulesets.Objects;
using osu.Game.Rulesets.Objects.Types;
using osu.Game.Rulesets.Osu.Objects;
using osu.Game.Rulesets.Taiko.Objects;

namespace DiffcalcOracle;

internal sealed class Job
{
    public string Fixture { get; init; } = "";
    public string Source { get; init; } = "";
    public string Target { get; init; } = "";
    public string[] Mods { get; init; } = Array.Empty<string>();
}

internal sealed class JobFile
{
    public List<Job> Difficulty { get; init; } = new();
    public Dictionary<string, List<Job>> Playable { get; init; } = new();
}

internal static class Generate
{
    public static JobFile ReadJobs(string path)
    {
        using var doc = JsonDocument.Parse(File.ReadAllText(path));
        var root = doc.RootElement;

        Job ReadJob(JsonElement e) => new()
        {
            Fixture = e.GetProperty("fixture").GetString()!,
            Source = e.GetProperty("source").GetString()!,
            Target = e.GetProperty("target").GetString()!,
            Mods = e.GetProperty("mods").EnumerateArray().Select(m => m.GetString()!).ToArray(),
        };

        var file = new JobFile();
        foreach (var e in root.GetProperty("difficulty").EnumerateArray()) file.Difficulty.Add(ReadJob(e));
        foreach (var p in root.GetProperty("playable").EnumerateObject())
            file.Playable[p.Name] = p.Value.EnumerateArray().Select(ReadJob).ToList();
        return file;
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
            result.Mods = ModFactory.Create(target, job.Mods);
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
            w.WriteBoolean("hyperDash", p.HyperDash);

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
        }

        w.WriteEndObject();
    }
}
