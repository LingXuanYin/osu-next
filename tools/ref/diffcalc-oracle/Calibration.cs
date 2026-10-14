// Calibration: recompute every vector asserted by the four official *DifficultyCalculatorTest classes
// with the same set-up as ppy's DifficultyCalculatorTest (see Fixtures.Load), and compare:
//   star rating  within CHECK_PRECISION = 0.00001 (ppy's tolerance), max combo exactly.
// The expected numbers below are the numeric facts asserted by those tests at the pinned commit
// (they are also what src/difficulty/*/calculator.test.mts asserts); the fixtures are read from the
// exported official tree, not from this repository. Also checks that the repository copies of the
// fixtures are byte-identical (after CRLF normalisation) to the official ones, so that the outputs
// generated from the repository copies are covered by this calibration.

using System.Text.Json;
using osu.Game.Rulesets.Catch.Mods;
using osu.Game.Rulesets.Difficulty;
using osu.Game.Rulesets.Mania.Mods;
using osu.Game.Rulesets.Mods;
using osu.Game.Rulesets.Osu.Mods;
using osu.Game.Rulesets.Taiko.Mods;

namespace DiffcalcOracle;

internal static class Calibration
{
    public const double CheckPrecision = 0.00001;

    private sealed record Vector(string Test, string Ruleset, string Name, Func<Mod[]> Mods, double Star, int Combo);

    private static readonly Func<Mod[]> noMods = () => Array.Empty<Mod>();

    private static readonly Vector[] vectors =
    {
        // OsuDifficultyCalculatorTest.Test
        new("Osu.Test", "osu", "diffcalc-test", noMods, 6.5243170265483581d, 239),
        new("Osu.Test", "osu", "zero-length-sliders", noMods, 1.3280410795791415d, 54),
        new("Osu.Test", "osu", "very-fast-slider", noMods, 0.40867325147697559d, 4),
        new("Osu.Test", "osu", "nan-slider", noMods, 0.87058175794353554d, 6),
        new("Osu.Test", "osu", "801165", noMods, 6.3059767387139756d, 2359),
        // OsuDifficultyCalculatorTest.TestClockRateAdjusted
        new("Osu.TestClockRateAdjusted", "osu", "diffcalc-test", () => new Mod[] { new OsuModDoubleTime() }, 9.4677607900646308d, 239),
        new("Osu.TestClockRateAdjusted", "osu", "zero-length-sliders", () => new Mod[] { new OsuModDoubleTime() }, 1.6856612715618886d, 54),
        new("Osu.TestClockRateAdjusted", "osu", "very-fast-slider", () => new Mod[] { new OsuModDoubleTime() }, 0.53588473186572561d, 4),
        // OsuDifficultyCalculatorTest.TestClassicMod
        new("Osu.TestClassicMod", "osu", "diffcalc-test", () => new Mod[] { new OsuModClassic() }, 6.5243170265483581d, 239),
        new("Osu.TestClassicMod", "osu", "zero-length-sliders", () => new Mod[] { new OsuModClassic() }, 1.3280410795791415d, 54),
        new("Osu.TestClassicMod", "osu", "very-fast-slider", () => new Mod[] { new OsuModClassic() }, 0.40867325147697559d, 4),
        // TaikoDifficultyCalculatorTest
        new("Taiko.Test", "taiko", "diffcalc-test", noMods, 3.3190848563395079d, 200),
        new("Taiko.Test", "taiko", "diffcalc-test-strong", noMods, 3.3190848563395079d, 200),
        new("Taiko.TestClockRateAdjusted", "taiko", "diffcalc-test", () => new Mod[] { new TaikoModDoubleTime() }, 4.4551414906554987d, 200),
        new("Taiko.TestClockRateAdjusted", "taiko", "diffcalc-test-strong", () => new Mod[] { new TaikoModDoubleTime() }, 4.4551414906554987d, 200),
        // CatchDifficultyCalculatorTest
        new("Catch.Test", "catch", "diffcalc-test", noMods, 4.039861734717169d, 127),
        new("Catch.TestClockRateAdjusted", "catch", "diffcalc-test", () => new Mod[] { new CatchModDoubleTime() }, 5.1527173897800873d, 127),
        // ManiaDifficultyCalculatorTest
        new("Mania.Test", "mania", "diffcalc-test", noMods, 2.3493769750220914d, 242),
        new("Mania.TestClockRateAdjusted", "mania", "diffcalc-test", () => new Mod[] { new ManiaModDoubleTime() }, 2.797245912537965d, 242),
    };

    // OsuDifficultyCalculatorTest.TestTimedExtended: (time, maxCombo, starRating) on osu diffcalc-test, no mods.
    private static readonly (double Time, int Combo, double Star)[] timedVectors =
    {
        (500, 1, 0), (1000, 2, 0.16948857823852109), (1500, 3, 0.26606949612932967), (2000, 4, 0.35775631754708426),
        (2500, 5, 0.56319343599556226), (17000, 62, 5.6685465406782036), (18000, 63, 5.7272669362777702),
        (18125, 64, 5.7347762555961532), (61500, 160, 6.5240565852553738), (70000, 176, 6.5240609777925842),
        (74600, 195, 6.5240617806983261),
    };

    /// <summary>Where the official test resources live inside the exported tree.</summary>
    public static string OfficialResource(string osuRoot, string ruleset, string name) => Path.Combine(osuRoot, ruleset switch
    {
        // ppy's TaikoDifficultyCalculatorTest reads its beatmaps from the Taiko project itself, the others from the *.Tests project.
        "taiko" => "osu.Game.Rulesets.Taiko/Resources/Testing/Beatmaps",
        "osu" => "osu.Game.Rulesets.Osu.Tests/Resources/Testing/Beatmaps",
        "catch" => "osu.Game.Rulesets.Catch.Tests/Resources/Testing/Beatmaps",
        "mania" => "osu.Game.Rulesets.Mania.Tests/Resources/Testing/Beatmaps",
        _ => throw new ArgumentException(ruleset),
    }, name + ".osu");

    private static bool SameAttributes(DifficultyAttributes a, DifficultyAttributes b)
    {
        if (a.GetType() != b.GetType() || a.StarRating != b.StarRating || a.MaxCombo != b.MaxCombo)
            return false;

        return a.ToDatabaseAttributes().SequenceEqual(b.ToDatabaseAttributes());
    }

    public static bool Run(string osuRoot, string repoRoot, string outPath, Action<Utf8JsonWriter> header)
    {
        var rows = new List<string>();
        bool allPass = true;

        Console.WriteLine($"{"test",-28} {"fixture",-22} {"mods",-4} {"expected SR",22} {"oracle SR",22} {"|diff|",11} {"combo exp/oracle",17} verdict");

        foreach (var v in vectors)
        {
            var ruleset = Rulesets.Create(v.Ruleset);
            var working = Fixtures.Load(OfficialResource(osuRoot, v.Ruleset, v.Name), v.Ruleset);
            var calc = ruleset.CreateDifficultyCalculator(working);
            var mods = v.Mods();

            var attributes = calc.Calculate(mods);
            var timed = calc.CalculateTimed(mods);

            double diff = Math.Abs(attributes.StarRating - v.Star);
            bool timedSame = SameAttributes(timed.Last().Attributes, attributes);
            bool pass = diff <= CheckPrecision && attributes.MaxCombo == v.Combo && timedSame;
            allPass &= pass;

            string modText = string.Join("+", mods.Select(m => m.Acronym));
            if (modText.Length == 0) modText = "-";
            string combos = v.Combo + "/" + attributes.MaxCombo;
            string verdict = (pass ? "PASS" : "FAIL") + (timedSame ? "" : " (CalculateTimed().Last != Calculate())");
            Console.WriteLine($"{v.Test,-28} {v.Name,-22} {modText,-4} {v.Star,22:R} {attributes.StarRating,22:R} {diff,11:E3} {combos,17} {verdict}");

            rows.Add(Json.Line(w =>
            {
                w.WriteStartObject();
                w.WriteString("test", v.Test);
                w.WriteString("ruleset", v.Ruleset);
                w.WriteString("fixture", v.Name);
                w.WriteStartArray("mods");
                foreach (var m in mods) w.WriteStringValue(m.Acronym);
                w.WriteEndArray();
                w.Num("expectedStarRating", v.Star);
                w.Num("oracleStarRating", attributes.StarRating);
                w.Num("absDiff", diff);
                w.WriteNumber("expectedMaxCombo", v.Combo);
                w.WriteNumber("oracleMaxCombo", attributes.MaxCombo);
                w.WriteBoolean("timedLastEqualsFinal", timedSame);
                w.WriteBoolean("pass", pass);
                w.WriteEndObject();
            }));
        }

        // TestTimedExtended
        {
            var ruleset = Rulesets.Create("osu");
            var working = Fixtures.Load(OfficialResource(osuRoot, "osu", "diffcalc-test"), "osu");
            var timedByTime = ruleset.CreateDifficultyCalculator(working).CalculateTimed().ToDictionary(a => a.Time, a => (a.Attributes.StarRating, a.Attributes.MaxCombo));

            foreach (var (time, combo, star) in timedVectors)
            {
                var got = timedByTime[time];
                double diff = Math.Abs(got.StarRating - star);
                bool pass = diff <= CheckPrecision && got.MaxCombo == combo;
                allPass &= pass;
                string label = "Osu.TestTimedExtended@" + time;
                string combos = combo + "/" + got.MaxCombo;
                Console.WriteLine($"{label,-28} {"diffcalc-test",-22} {"-",-4} {star,22:R} {got.StarRating,22:R} {diff,11:E3} {combos,17} {(pass ? "PASS" : "FAIL")}");

                rows.Add(Json.Line(w =>
                {
                    w.WriteStartObject();
                    w.WriteString("test", "Osu.TestTimedExtended");
                    w.WriteString("ruleset", "osu");
                    w.WriteString("fixture", "diffcalc-test");
                    w.WriteStartArray("mods");
                    w.WriteEndArray();
                    w.Num("time", time);
                    w.Num("expectedStarRating", star);
                    w.Num("oracleStarRating", got.StarRating);
                    w.Num("absDiff", diff);
                    w.WriteNumber("expectedMaxCombo", combo);
                    w.WriteNumber("oracleMaxCombo", got.MaxCombo);
                    w.WriteBoolean("pass", pass);
                    w.WriteEndObject();
                }));
            }
        }

        // Repository copies of the fixtures vs the official resources.
        var identity = new List<string>();
        var pairs = new List<(string Repo, string Official)>();

        foreach (string name in new[] { "diffcalc-test", "zero-length-sliders", "very-fast-slider", "nan-slider" })
            pairs.Add(($"src/difficulty/osu/fixtures/{name}.osu", OfficialResource(osuRoot, "osu", name)));
        foreach (string name in new[] { "diffcalc-test", "diffcalc-test-strong" })
            pairs.Add(($"src/difficulty/taiko/fixtures/{name}.osu", OfficialResource(osuRoot, "taiko", name)));
        pairs.Add(("src/difficulty/catch/fixtures/diffcalc-test.osu", OfficialResource(osuRoot, "catch", "diffcalc-test")));
        pairs.Add(("src/difficulty/mania/fixtures/diffcalc-test.osu", OfficialResource(osuRoot, "mania", "diffcalc-test")));
        foreach (string name in new[] { "hardrock-repeat-slider", "hardrock-spinner", "hardrock-stream" })
            pairs.Add(($"src/mods/fixtures/catch-conversion/{name}.osu", OfficialResource(osuRoot, "catch", name)));

        foreach (var (repo, official) in pairs)
        {
            string repoHash = Fixtures.Sha256Lf(Path.Combine(repoRoot, repo));
            string officialHash = Fixtures.Sha256Lf(official);
            bool same = repoHash == officialHash;
            allPass &= same;
            Console.WriteLine($"fixture identity {(same ? "SAME" : "DIFFERENT"),-9} {repo}");
            identity.Add(Json.Line(w =>
            {
                w.WriteStartObject();
                w.WriteString("repoFixture", repo);
                w.WriteString("sha256Lf", repoHash);
                w.WriteBoolean("identicalToOfficialResource", same);
                w.WriteEndObject();
            }));
        }

        Console.WriteLine(allPass ? "CALIBRATION: ALL PASS" : "CALIBRATION: FAILED");

        Json.WriteFile(outPath, Json.Document(w =>
        {
            w.WriteStartObject();
            header(w);
            w.Num("checkPrecision", CheckPrecision);
            w.WriteString("note", "Vectors are the numeric facts asserted by the official *DifficultyCalculatorTest classes at the pinned commit; oracle values are recomputed by this tool with the same set-up (LegacyBeatmapDecoder.ApplyOffsets = false, BeatmapInfo.Ruleset = the ruleset under test). Star rating must match within checkPrecision, max combo exactly, and CalculateTimed().Last() must equal Calculate().");
            w.WriteBoolean("allPass", allPass);
            w.WriteStartArray("vectors");
            foreach (string r in rows) w.Raw(r, 4);
            w.WriteEndArray();
            w.WriteStartArray("fixtureIdentity");
            foreach (string r in identity) w.Raw(r, 4);
            w.WriteEndArray();
            w.WriteEndObject();
        }));

        return allPass;
    }
}
