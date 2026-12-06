// Diagnose: diagnostic-only subcommand (22h-3b). Dumps, one JSON line per difficulty hit object, the quantities
// the official osu! Flashlight skill consumes and produces, so a product-side dump can be diffed against it.
// It never writes into src/difficulty/fixtures/oracle/ and shares nothing with `generate` / `calibrate`
// except the fixture loader and the JSON helpers (both unchanged).
//
//   dotnet DiffcalcOracle.dll diagnose-osu <common options> --fixture <repo-relative .osu> --mods FL[,AP,...] --out <file>
//
// Input path: the fixture is decoded exactly like a `generate` job (Fixtures.Load, osu! source, osu! target), the
// mods are the official defaults (ModFactory.Create), and the playable beatmap / difficulty objects / skills are built
// by the official OsuDifficultyCalculator's own protected methods (via a subclass), in the order
// DifficultyCalculator.Calculate uses. Nothing official is modified or copied.
//
// Records ("kind"):
//   header  - beatmap-level numbers (hit object count, difficulty object count, radius, preempt, mods).
//   object  - per difficulty hit object: the inputs the evaluator reads (all taken from the official
//             OsuDifficultyHitObject / OsuHitObject), the evaluator's intermediates (a line-by-line transcription of
//             FlashlightEvaluator.EvaluateDifficultyOf, checked bit-for-bit against the official return value
//             per object: "transcriptionMatches"), the official evaluator result, the strain skill's value
//             after Process() (Skill.GetObjectDifficulties(), public API) and the D116 factor. 22h-3d adds the
//             ReadingEvaluator perfect-stack branch's inputs: preemptClock, prevClockStartTime, opacityAtPrevHidden
//             and the three conditions (condLazyJumpZero, condOpacityAtPrevZero, condPrevStartAfterPreempt) with
//             their conjunction perfectStackBranch.
//   summary - the Flashlight skill's `totalObjects` field (read by reflection - it is private readonly), the strain
//             peaks, the DifficultyValue() pieces, and every input of the star-rating combination.
//
// Floats (C# single) are written as the shortest decimal that round-trips as float32, doubles as float64 (README.md).

using System.Reflection;
using System.Text.Json;
using osu.Game.Beatmaps;
using osu.Game.Rulesets;
using osu.Game.Rulesets.Difficulty;
using osu.Game.Rulesets.Difficulty.Preprocessing;
using osu.Game.Rulesets.Difficulty.Skills;
using osu.Game.Rulesets.Difficulty.Utils;
using osu.Game.Rulesets.Mods;
using osu.Game.Rulesets.Objects.Types;
using osu.Game.Rulesets.Osu;
using osu.Game.Rulesets.Osu.Difficulty;
using osu.Game.Rulesets.Osu.Difficulty.Evaluators;
using osu.Game.Rulesets.Osu.Difficulty.Preprocessing;
using osu.Game.Rulesets.Osu.Difficulty.Skills;
using osu.Game.Rulesets.Osu.Mods;
using osu.Game.Rulesets.Osu.Objects;
using osuTK;

namespace DiffcalcOracle;

internal static class Diagnose
{
    /// <summary>Exposes the protected pipeline of the official calculator; adds no logic of its own.</summary>
    private sealed class ProbeCalculator : OsuDifficultyCalculator
    {
        private readonly IRulesetInfo rulesetInfo;

        public ProbeCalculator(IRulesetInfo ruleset, IWorkingBeatmap working)
            : base(ruleset, working)
        {
            rulesetInfo = ruleset;
        }

        /// <summary>The same steps as DifficultyCalculator.Calculate: deep-clone mods, playable beatmap, skills, difficulty objects.</summary>
        public (IBeatmap Beatmap, Mod[] Mods, Skill[] Skills, DifficultyHitObject[] Objects) Prepare(IEnumerable<Mod> mods)
        {
            var playableMods = mods.Select(m => m.DeepClone()).ToArray();
            var beatmap = WorkingBeatmap.GetPlayableBeatmap(rulesetInfo, playableMods);
            var skills = CreateSkills(beatmap, playableMods);
            var objects = SortObjects(CreateDifficultyHitObjects(beatmap, playableMods)).ToArray();
            return (beatmap, playableMods, skills, objects);
        }

        public DifficultyAttributes Attributes(IBeatmap beatmap, Mod[] mods, Skill[] skills) => CreateDifficultyAttributes(beatmap, mods, skills);
    }

    private sealed class Step
    {
        public int I;
        public double JumpDistance, StackNerf, OpacityBonus, CumulativeStrainTime, Contribution;
        public double? CurrentAngle, PrevAngle;
    }

    private sealed class Probe
    {
        public double SmallDistNerf = 1.0, CumulativeStrainTime, RawSum, AfterPow, AngleRepeatCount, AfterHidden, AfterAngle, SliderBonus, PixelTravelDistance, Result;
        public double ScalingFactor;
        public readonly List<Step> Steps = new();
    }

    /// <summary>Line-by-line transcription of FlashlightEvaluator.EvaluateDifficultyOf (pinned-b11b274d) that records intermediates.</summary>
    private static Probe TranscribeFlashlightEvaluator(DifficultyHitObject current, IReadOnlyList<Mod> mods)
    {
        var p = new Probe();

        if (current.BaseObject is Spinner)
            return p;

        const double max_opacity_bonus = 0.4;
        const double hidden_bonus = 0.2;
        const double min_velocity = 0.5;
        const double slider_multiplier = 1.3;
        const double min_angle_multiplier = 0.2;

        var osuCurrent = (OsuDifficultyHitObject)current;
        var osuHitObject = (OsuHitObject)osuCurrent.BaseObject;

        double scalingFactor = 52.0 / osuHitObject.Radius;
        p.ScalingFactor = scalingFactor;
        double smallDistNerf = 1.0;
        double cumulativeStrainTime = 0.0;
        double flashlightDifficulty = 0.0;
        OsuDifficultyHitObject lastObj = osuCurrent;
        double angleRepeatCount = 0.0;

        for (int i = 0; i < Math.Min(current.Index, 10); i++)
        {
            var currentObj = (OsuDifficultyHitObject)current.Previous(i);
            var currentHitObject = (OsuHitObject)currentObj.BaseObject;

            cumulativeStrainTime += lastObj.AdjustedDeltaTime;

            if (!(currentObj.BaseObject is Spinner))
            {
                double jumpDistance = (osuHitObject.StackedPosition - currentHitObject.StackedEndPosition).Length;

                if (i == 0)
                    smallDistNerf = Math.Min(1.0, jumpDistance / 75.0);

                double stackNerf = Math.Min(1.0, (currentObj.LazyJumpDistance / scalingFactor) / 25.0);

                double opacityBonus = 1.0 + max_opacity_bonus * (1.0 - osuCurrent.OpacityAt(currentHitObject.StartTime, mods.OfType<OsuModHidden>().Any(m => !m.OnlyFadeApproachCircles.Value)));

                double contribution = stackNerf * opacityBonus * scalingFactor * jumpDistance / cumulativeStrainTime;
                flashlightDifficulty += contribution;

                var step = new Step { I = i, JumpDistance = jumpDistance, StackNerf = stackNerf, OpacityBonus = opacityBonus, CumulativeStrainTime = cumulativeStrainTime, Contribution = contribution };

                if (currentObj.Angle != null && osuCurrent.Angle != null)
                {
                    step.CurrentAngle = osuCurrent.Angle.Value;
                    step.PrevAngle = currentObj.Angle.Value;

                    if (Math.Abs(currentObj.Angle.Value - osuCurrent.Angle.Value) < 0.02)
                        angleRepeatCount += Math.Max(1.0 - 0.1 * i, 0.0);
                }

                p.Steps.Add(step);
            }

            lastObj = currentObj;
        }

        p.SmallDistNerf = smallDistNerf;
        p.CumulativeStrainTime = cumulativeStrainTime;
        p.RawSum = flashlightDifficulty;
        p.AngleRepeatCount = angleRepeatCount;

        flashlightDifficulty = DiffUtils.Pow(smallDistNerf * flashlightDifficulty, 2);
        p.AfterPow = flashlightDifficulty;

        if (mods.OfType<OsuModHidden>().Any())
            flashlightDifficulty *= 1.0 + hidden_bonus;
        p.AfterHidden = flashlightDifficulty;

        flashlightDifficulty *= min_angle_multiplier + (1.0 - min_angle_multiplier) / (angleRepeatCount + 1.0);
        p.AfterAngle = flashlightDifficulty;

        double sliderBonus = 0.0;

        if (osuCurrent.BaseObject is Slider osuSlider)
        {
            double pixelTravelDistance = osuCurrent.LazyTravelDistance / scalingFactor;
            p.PixelTravelDistance = pixelTravelDistance;

            sliderBonus = DiffUtils.Pow(Math.Max(0.0, pixelTravelDistance / osuCurrent.TravelTime - min_velocity), 0.5);
            sliderBonus *= pixelTravelDistance;

            if (osuSlider.RepeatCount > 0)
                sliderBonus /= (osuSlider.RepeatCount + 1);
        }

        p.SliderBonus = sliderBonus;
        flashlightDifficulty += sliderBonus * slider_multiplier;
        p.Result = flashlightDifficulty;
        return p;
    }

    private static void WriteVec(Utf8JsonWriter w, string name, Vector2 v)
    {
        w.WriteStartArray(name);
        w.WriteNumberValue(v.X);
        w.WriteNumberValue(v.Y);
        w.WriteEndArray();
    }

    private static void WriteNullable(Utf8JsonWriter w, string name, double? v)
    {
        if (v.HasValue) w.Num(name, v.Value);
        else w.WriteNull(name);
    }

    private static string TypeName(object o) => o switch
    {
        Slider => "slider",
        Spinner => "spinner",
        HitCircle => "circle",
        _ => o.GetType().Name,
    };

    public static int Run(string repoRoot, string fixture, string[] modAcronyms, string outPath)
    {
        var target = new OsuRuleset();
        var mods = ModFactory.Create(target, modAcronyms);
        var working = Fixtures.Load(Path.Combine(repoRoot, fixture), "osu");
        var calc = new ProbeCalculator(target.RulesetInfo, working);
        var (beatmap, playableMods, skills, objects) = calc.Prepare(mods);

        var flashlight = skills.OfType<Flashlight>().SingleOrDefault();
        var lines = new List<string>();

        double firstRadius = beatmap.HitObjects.Count > 0 ? ((OsuHitObject)beatmap.HitObjects[0]).Radius : 0;
        double firstPreempt = beatmap.HitObjects.Count > 0 ? ((OsuHitObject)beatmap.HitObjects[0]).TimePreempt : 0;

        lines.Add(Json.Line(w =>
        {
            w.WriteStartObject();
            w.WriteString("kind", "header");
            w.WriteString("fixture", fixture);
            w.WriteStartArray("mods");
            foreach (var m in playableMods) Json.WriteMod(w, m);
            w.WriteEndArray();
            w.WriteNumber("beatmapHitObjectsCount", beatmap.HitObjects.Count);
            w.WriteNumber("difficultyObjectCount", objects.Length);
            w.Num("firstObjectRadius", firstRadius);
            w.Num("firstObjectTimePreempt", firstPreempt);
            w.WriteBoolean("hasFlashlightSkill", flashlight != null);
            w.WriteEndObject();
        }));

        // Process like DifficultyCalculator.Calculate: every difficulty object goes to every skill, in order.
        int mismatches = 0;

        for (int n = 0; n < objects.Length; n++)
        {
            var obj = objects[n];

            foreach (var skill in skills)
                skill.Process(obj);

            var osuObj = (OsuDifficultyHitObject)obj;
            var hit = (OsuHitObject)obj.BaseObject;
            var probe = TranscribeFlashlightEvaluator(obj, playableMods);
            double official = FlashlightEvaluator.EvaluateDifficultyOf(obj, playableMods);
            bool matches = BitConverter.DoubleToInt64Bits(official) == BitConverter.DoubleToInt64Bits(probe.Result);
            if (!matches) mismatches++;

            double od = osuObj.OverallDifficulty;
            double d116 = 0.985 + DiffUtils.Pow(Math.Max(0, od), 2) / 4000;
            double strain = flashlight != null ? flashlight.GetObjectDifficulties()[n] : 0.0;

            lines.Add(Json.Line(w =>
            {
                w.WriteStartObject();
                w.WriteString("kind", "object");
                w.WriteNumber("i", obj.Index);
                w.WriteString("type", TypeName(obj.BaseObject));
                w.Num("startTime", obj.BaseObject.StartTime);
                w.Num("clockStartTime", obj.StartTime);
                w.Num("deltaTime", obj.DeltaTime);
                w.Num("adjustedDeltaTime", osuObj.AdjustedDeltaTime);
                w.Num("hitWindowGreat", obj.HitWindowGreat);
                w.Num("overallDifficulty", od);
                w.Num("radius", hit.Radius);
                w.Num("timePreempt", hit.TimePreempt);
                w.Num("timeFadeIn", hit.TimeFadeIn);
                WriteVec(w, "stackedPosition", hit.StackedPosition);
                WriteVec(w, "stackedEndPosition", hit.StackedEndPosition);
                w.WriteNumber("stackHeight", hit.StackHeight);
                w.Num("lazyJumpDistance", osuObj.LazyJumpDistance);
                w.Num("jumpDistance", osuObj.JumpDistance);
                w.Num("lazyTravelDistance", osuObj.LazyTravelDistance);
                w.Num("lazyTravelTime", osuObj.LazyTravelTime);
                w.Num("travelDistance", osuObj.TravelDistance);
                w.Num("travelTime", osuObj.TravelTime);
                WriteNullable(w, "angle", osuObj.Angle);
                if (obj.BaseObject is Slider s) w.WriteNumber("repeatCount", s.RepeatCount);

                // 22h-3d: ReadingEvaluator.calculateHiddenDifficulty's perfect-stack branch (official line 137), per object:
                // the three conditions as separate booleans and their conjunction. Reads only; the evaluator is not changed.
                w.Num("preemptClock", osuObj.Preempt);
                var prev = osuObj.Previous(0);
                bool condLazyZero = osuObj.LazyJumpDistance == 0;
                bool condOpacityZero = false, condPrevAfterPreempt = false;
                if (prev == null)
                {
                    w.WriteNull("prevClockStartTime");
                    w.WriteNull("opacityAtPrevHidden");
                }
                else
                {
                    double opacityAtPrev = osuObj.OpacityAt(prev.BaseObject.StartTime, true);
                    condOpacityZero = opacityAtPrev == 0;
                    condPrevAfterPreempt = prev.StartTime > osuObj.StartTime - osuObj.Preempt;
                    w.Num("prevClockStartTime", prev.StartTime);
                    w.Num("opacityAtPrevHidden", opacityAtPrev);
                }
                w.WriteBoolean("condLazyJumpZero", condLazyZero);
                w.WriteBoolean("condOpacityAtPrevZero", condOpacityZero);
                w.WriteBoolean("condPrevStartAfterPreempt", condPrevAfterPreempt);
                w.WriteBoolean("perfectStackBranch", condLazyZero && condOpacityZero && condPrevAfterPreempt);

                w.Num("scalingFactor", probe.ScalingFactor);
                w.Num("smallDistNerf", probe.SmallDistNerf);
                w.Num("cumulativeStrainTime", probe.CumulativeStrainTime);
                w.Num("rawSum", probe.RawSum);
                w.Num("afterPow", probe.AfterPow);
                w.Num("afterHidden", probe.AfterHidden);
                w.Num("angleRepeatCount", probe.AngleRepeatCount);
                w.Num("afterAngle", probe.AfterAngle);
                w.Num("pixelTravelDistance", probe.PixelTravelDistance);
                w.Num("sliderBonus", probe.SliderBonus);
                w.Num("transcribedResult", probe.Result);
                w.Num("evaluator", official);
                w.WriteBoolean("transcriptionMatches", matches);
                w.Num("d116Factor", d116);
                w.Num("strain", strain);

                w.WriteStartArray("steps");
                foreach (var st in probe.Steps)
                {
                    w.WriteStartObject();
                    w.WriteNumber("i", st.I);
                    w.Num("jumpDistance", st.JumpDistance);
                    w.Num("stackNerf", st.StackNerf);
                    w.Num("opacityBonus", st.OpacityBonus);
                    w.Num("cumulativeStrainTime", st.CumulativeStrainTime);
                    w.Num("contribution", st.Contribution);
                    WriteNullable(w, "currentAngle", st.CurrentAngle);
                    WriteNullable(w, "prevAngle", st.PrevAngle);
                    w.WriteEndObject();
                }
                w.WriteEndArray();
                w.WriteEndObject();
            }));
        }

        var attributes = (OsuDifficultyAttributes)calc.Attributes(beatmap, playableMods, skills);

        // The same combination CreateDifficultyAttributes does, recomputed from its public outputs for transparency.
        double baseAim = OsuPerformanceCalculator.DifficultyToPerformance(attributes.AimDifficulty);
        double baseSpeed = HarmonicSkill.DifficultyToPerformance(attributes.SpeedDifficulty);
        double baseReading = HarmonicSkill.DifficultyToPerformance(attributes.ReadingDifficulty);
        // FlashlightDifficulty is null without FL from 2026.1117.0-lazer on (CreateDifficultyAttributes then uses 0 for the flashlight performance).
        double baseFlashlight = attributes.FlashlightDifficulty is double flashlightDifficulty ? Flashlight.DifficultyToPerformance(flashlightDifficulty) : 0.0;
        double baseCognition = OsuDifficultyCalculator.SumCognitionDifficulty(baseReading, baseFlashlight);
        double basePerformance = DiffUtils.Norm(OsuPerformanceCalculator.PERFORMANCE_NORM_EXPONENT, baseAim, baseSpeed, baseCognition);
        double star = Math.Cbrt(basePerformance * OsuPerformanceCalculator.PERFORMANCE_BASE_MULTIPLIER);

        // The reference value `generate` would write for this job (a fresh decode and a fresh Calculate).
        var generateCalc = target.CreateDifficultyCalculator(Fixtures.Load(Path.Combine(repoRoot, fixture), "osu"));
        double generateStar = generateCalc.Calculate(mods).StarRating;

        lines.Add(Json.Line(w =>
        {
            w.WriteStartObject();
            w.WriteString("kind", "summary");
            w.WriteNumber("evaluatorTranscriptionMismatches", mismatches);

            if (flashlight != null)
            {
                var totalObjectsField = typeof(Flashlight).GetField("totalObjects", BindingFlags.NonPublic | BindingFlags.Instance)
                                        ?? throw new InvalidOperationException("Flashlight.totalObjects not found");
                int totalObjects = (int)totalObjectsField.GetValue(flashlight)!;

                var peaks = flashlight.GetCurrentStrainPeaks().ToArray();
                double sum = peaks.Sum();
                double multiplier = 0.7 + 0.1 * Math.Min(1.0, totalObjects / 200.0) + (totalObjects > 200 ? 0.2 * Math.Min(1.0, (totalObjects - 200) / 200.0) : 0.0);

                w.WriteNumber("flashlightTotalObjects", totalObjects);
                w.WriteStartArray("strainPeaks");
                foreach (double pk in peaks) w.WriteNumberValue(pk);
                w.WriteEndArray();
                w.Num("peakSum", sum);
                w.Num("lengthMultiplier", multiplier);
                w.Num("transcribedDifficultyValue", sum * multiplier);
                w.Num("flashlightDifficultyValue", flashlight.DifficultyValue());
            }

            w.Num("aimRating", attributes.AimDifficulty);
            w.Num("speedRating", attributes.SpeedDifficulty);
            w.Num("readingRating", attributes.ReadingDifficulty);
            w.Num("flashlightRating", attributes.FlashlightDifficulty ?? 0.0);
            w.Num("baseAimPerformance", baseAim);
            w.Num("baseSpeedPerformance", baseSpeed);
            w.Num("baseReadingPerformance", baseReading);
            w.Num("baseFlashlightPerformance", baseFlashlight);
            w.Num("baseCognitionPerformance", baseCognition);
            w.Num("basePerformance", basePerformance);
            w.Num("starRatingFromProbePath", attributes.StarRating);
            w.Num("starRatingRecomputed", star);
            w.Num("starRatingFromGenerateCalculate", generateStar);
            w.WriteNumber("maxCombo", attributes.MaxCombo);
            w.WriteEndObject();
        }));

        Json.WriteFile(outPath, string.Join("\n", lines) + "\n");
        Console.WriteLine($"diagnose-osu: {objects.Length} objects, transcription mismatches {mismatches}, star {attributes.StarRating:R} (generate path {generateStar:R}) -> {outPath}");
        return mismatches == 0 ? 0 : 4;
    }
}
