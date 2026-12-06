// DiffcalcOracle: runs the official osu! difficulty calculators and playable-beatmap pipeline
// (compiled from the pinned ppy/osu tree by run.mjs) on the repository's MIT test fixtures and writes
// deterministic JSON. See README.md.
//
//   dotnet DiffcalcOracle.dll calibrate --osu-root <dir> --repo-root <dir> --out <file> --commit <sha> --tag <tag> --sdk <ver>
//   dotnet DiffcalcOracle.dll generate  --osu-root <dir> --repo-root <dir> --jobs <jobs.json> --out-dir <dir> --commit <sha> --tag <tag> --sdk <ver> [--profile 22f]
//   dotnet DiffcalcOracle.dll diagnose-osu --osu-root <dir> --repo-root <dir> --commit <sha> --tag <tag> --sdk <ver> --fixture <repo-relative .osu> --mods FL[,..] --out <file>   (diagnostics only, see Diagnose.cs)
//
// Exit codes: 0 ok, 1 usage error, 2 calibration failed, 3 one or more jobs failed (outputs are still written, failing jobs carry an "error" field).

using System.Reflection;
using System.Runtime.InteropServices;
using System.Text.Json;

namespace DiffcalcOracle;

internal static class Program
{
    private static int Main(string[] args)
    {
        if (args.Length == 0)
        {
            Console.Error.WriteLine("usage: DiffcalcOracle (calibrate|generate) --osu-root <dir> --repo-root <dir> ...");
            return 1;
        }

        string command = args[0];
        var options = new Dictionary<string, string>();

        for (int i = 1; i + 1 < args.Length; i += 2)
            options[args[i].TrimStart('-')] = args[i + 1];

        string Opt(string name) => options.TryGetValue(name, out string? v) ? v : throw new ArgumentException($"missing --{name}");

        string osuRoot = Path.GetFullPath(Opt("osu-root"));
        string repoRoot = Path.GetFullPath(Opt("repo-root"));
        string commit = Opt("commit");
        string tag = Opt("tag");
        string sdk = Opt("sdk");

        void Header(Utf8JsonWriter w) => WriteHeader(w, tag, commit, sdk);

        switch (command)
        {
            case "calibrate":
                return Calibration.Run(osuRoot, repoRoot, Path.GetFullPath(Opt("out")), Header) ? 0 : 2;

            case "generate":
                // --profile 22f (mod-settings profile): jobs may carry mod settings, playable-*.json gets the extra per-object fields (Generate.Extended).
                return RunGenerate(repoRoot, Path.GetFullPath(Opt("jobs")), Path.GetFullPath(Opt("out-dir")), Header, options.GetValueOrDefault("profile") == "22f");

            // Diagnostic only (22h-3b): per-object dump of the official osu! Flashlight pipeline. Writes only --out; never touches the fixtures.
            case "diagnose-osu":
                return Diagnose.Run(repoRoot, Opt("fixture"), Opt("mods").Split(',', StringSplitOptions.RemoveEmptyEntries), Path.GetFullPath(Opt("out")));

            default:
                Console.Error.WriteLine($"unknown command '{command}'");
                return 1;
        }
    }

    private static string InformationalVersion(Assembly assembly)
        => assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion ?? assembly.GetName().Version?.ToString() ?? "unknown";

    private static void WriteHeader(Utf8JsonWriter w, string tag, string commit, string sdk)
    {
        var framework = typeof(osu.Framework.Bindables.Bindable<>).Assembly;

        w.WriteString("schema", "diffcalc-oracle/1");
        w.WriteStartObject("generator");
        w.WriteString("tool", "tools/ref/diffcalc-oracle");
        w.WriteString("officialRepository", "https://github.com/ppy/osu");
        w.WriteString("officialTag", tag);
        w.WriteString("officialCommit", commit);
        w.WriteString("osuFrameworkAssembly", InformationalVersion(framework));
        w.WriteString("dotnetSdk", sdk);
        w.WriteString("dotnetRuntime", RuntimeInformation.FrameworkDescription);
        w.WriteString("targetFramework", "net10.0 (the target of the official projects from 2026.1117.0-lazer on; run with RollForward=Major)");
        w.WriteString("numberEncoding", "double: shortest decimal that round-trips as float64. float (C# single): shortest decimal that round-trips as float32 - read it, then apply Math.fround. Non-finite numbers are the strings NaN / Infinity / -Infinity. No timestamps.");
        w.WriteEndObject();
    }

    private static int RunGenerate(string repoRoot, string jobsPath, string outDir, Action<Utf8JsonWriter> header, bool extended)
    {
        Generate.Extended = extended;
        var allJobs = Generate.ReadJobs(jobsPath);
        int failed = 0;

        // Jobs the compiled official version cannot run (a mod or setting it does not have yet) are skipped and listed, not failed.
        List<(Job Job, string Reason)> Skipped(IEnumerable<Job> list)
            => list.Select(j => (Job: j, Reason: Generate.Unsupported(j))).Where(p => p.Reason != null).Select(p => (p.Job, p.Reason!)).ToList();

        var skippedDifficulty = Skipped(allJobs.Difficulty);
        var skippedPlayable = allJobs.Playable.ToDictionary(p => p.Key, p => Skipped(p.Value));
        foreach (var (job, reason) in skippedDifficulty.Concat(skippedPlayable.Values.SelectMany(v => v)))
            Console.WriteLine($"skipped: {job.Fixture} -> {job.Target} [{string.Join("+", job.Mods)}]: {reason}");

        var jobs = new JobFile
        {
            Difficulty = allJobs.Difficulty.Where(j => skippedDifficulty.All(s => s.Job != j)).ToList(),
            Playable = allJobs.Playable.ToDictionary(p => p.Key, p => p.Value.Where(j => skippedPlayable[p.Key].All(s => s.Job != j)).ToList()),
        };

        Dictionary<string, string> FixtureHashes(IEnumerable<Job> list)
            => list.Select(j => j.Fixture).Distinct().OrderBy(f => f, StringComparer.Ordinal)
                   .ToDictionary(f => f, f => Fixtures.Sha256Lf(Path.Combine(repoRoot, f)));

        void WriteFixtures(Utf8JsonWriter w, IEnumerable<Job> list)
        {
            w.WriteStartObject("fixtures");
            foreach (var (path, hash) in FixtureHashes(list).OrderBy(p => p.Key, StringComparer.Ordinal))
                w.WriteString(path, hash);
            w.WriteEndObject();
        }

        // difficulty.json (the 22f profile has no difficulty jobs and writes no difficulty.json)
        if (!extended || jobs.Difficulty.Count > 0)
        {
            var entries = new List<string>();

            foreach (var job in jobs.Difficulty)
            {
                var (entry, bad) = Generate.DifficultyEntry(repoRoot, job);
                entries.Add(entry);
                if (bad) { failed++; Console.Error.WriteLine($"difficulty job failed: {job.Fixture} -> {job.Target} [{string.Join("+", job.Mods)}]"); }
            }

            Json.WriteFile(Path.Combine(outDir, "difficulty.json"), Json.Document(w =>
            {
                w.WriteStartObject();
                header(w);
                Generate.WriteOfficialMods(w);
                WriteFixtures(w, jobs.Difficulty);
                w.WriteNumber("jobCount", entries.Count);
                Generate.WriteSkipped(w, skippedDifficulty);
                w.WriteStartArray("entries");
                foreach (string e in entries) w.Raw(e, 4);
                w.WriteEndArray();
                w.WriteEndObject();
            }));
            Console.WriteLine($"difficulty.json: {entries.Count} jobs");
        }

        // playable-<ruleset>.json
        foreach (string ruleset in Rulesets.Ids)
        {
            if (!jobs.Playable.TryGetValue(ruleset, out var list) || list.Count == 0)
                continue;

            var results = list.Select(j => Generate.ComputePlayable(repoRoot, j)).ToList();

            foreach (var r in results.Where(r => r.Error != null))
            {
                failed++;
                Console.Error.WriteLine($"playable job failed: {r.Job.Fixture} -> {r.Job.Target} [{string.Join("+", r.Job.Mods)}]: {r.Error}");
            }

            Json.WriteFile(Path.Combine(outDir, $"playable-{ruleset}.json"), Json.Document(w =>
            {
                w.WriteStartObject();
                header(w);
                if (extended) w.WriteString("profile", "22f: jobs carry mod settings; objects carry the extra fields listed in README.md (output fields)");
                if (extended && ruleset == "osu") Generate.OsuConstants(w);
                WriteFixtures(w, list);
                w.WriteNumber("jobCount", results.Count);
                Generate.WriteSkipped(w, skippedPlayable[ruleset]);
                w.WriteStartArray("jobs");
                foreach (var r in results) Generate.WritePlayable(w, r);
                w.WriteEndArray();
                w.WriteEndObject();
            }));
            Console.WriteLine($"playable-{ruleset}.json: {results.Count} jobs");
        }

        return failed == 0 ? 0 : 3;
    }
}
