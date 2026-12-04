using System;
using System.IO;

internal static class HostPolicyTests
{
    private static void Main()
    {
        const string trusted = "https://asitiso.github.io/expiry/?desktop=1";
        Assert(HostPolicy.AllowsDocument(trusted), "desktop URL is trusted");
        Assert(HostPolicy.AllowsDocument(trusted + "#api-settings"), "fragment stays in the app");
        Assert(HostPolicy.AllowsDocument("https://asitiso.github.io/expiry/index.html"), "app index is trusted");
        foreach (string untrusted in new[] {
            null, "about:blank", "http://asitiso.github.io/expiry/",
            "https://asitiso.github.io:8443/expiry/", "https://account@asitiso.github.io/expiry/",
            "https://asitiso.github.io.example.org/expiry/", "https://asitiso.github.io./expiry/",
            "https://asitiso.github.io/", "https://asitiso.github.io/expiry/other.html",
            "https://asitiso.github.io/expiry/../another-app/"
        })
        {
            Assert(!HostPolicy.AllowsDocument(untrusted), "blocks " + untrusted);
        }

        const string catalogShard = "https://asitiso.github.io/expiry/catalog/8800500.json";
        Assert(HostPolicy.CatalogShard(catalogShard, "GET") == "8800500.json", "trusted catalog GET resolves the prefix file");
        Assert(HostPolicy.CatalogShard(catalogShard, "POST") == null, "only GET can use the local catalog");
        foreach (string rejected in new[] {
            catalogShard + "?source=web", catalogShard + "?", catalogShard + "#section",
            catalogShard.Replace("https://", "http://"), catalogShard.Replace("github.io", "github.io.example.org"),
            catalogShard.Replace("github.io", "github.io:8443"), catalogShard.Replace("asitiso", "user@asitiso"),
            catalogShard.Replace("/expiry/", "/another-app/"), catalogShard.Replace("8800500", "88005001"),
            catalogShard.Replace("8800500", "88005a0"), catalogShard.Replace(".json", ".JSON"),
            catalogShard.Replace("/catalog/", "/catalog/nested/")
        })
        {
            Assert(HostPolicy.CatalogShard(rejected, "GET") == null, "leaves request to WebView2: " + rejected);
        }

        string sound;
        double volume;
        const string beep = "{\"type\":\"expiry-alert\",\"sound\":\"beep\",\"volume\":0.35}";
        Assert(HostPolicy.TryReadAlert(trusted, beep, out sound, out volume), "trusted beep accepted");
        Assert(sound == "beep" && Math.Abs(volume - 0.35) < 0.00001, "tone and volume preserved");
        Assert(HostPolicy.TryReadAlert(trusted, beep.Replace("beep", "bell").Replace("0.35", "0"), out sound, out volume)
            && sound == "bell" && volume == 0, "zero volume accepted");
        Assert(HostPolicy.TryReadAlert(trusted, beep.Replace("beep", "chime").Replace("0.35", "1"), out sound, out volume)
            && sound == "chime" && volume == 1, "full volume accepted");
        Assert(!HostPolicy.TryReadAlert("https://asitiso.github.io/", beep, out sound, out volume), "checks message source");
        foreach (string invalid in new[] {
            null, "{", "[]", new string(' ', 300) + beep, beep.Replace("expiry-alert", "notify"),
            beep.Replace("beep", "other"), beep.Replace("0.35", "\"0.35\""), beep.Replace("0.35", "true"),
            beep.Replace("0.35", "-0.1"), beep.Replace("0.35", "1.1"), beep.Replace("0.35", "1e10000"),
            beep.Replace("0.35", "[0.35]"), beep.Replace("\"type\"", "\"other\""),
            beep.Replace("0.35", "0.35,\"extra\":true")
        })
        {
            Assert(!HostPolicy.TryReadAlert(trusted, invalid, out sound, out volume), "rejects malformed input " + invalid);
        }

        byte[] previousTone = null;
        foreach (string name in new[] { "beep", "chime", "bell" })
        {
            byte[] full = AlertTones.CreateWave(name, 1);
            byte[] quiet = AlertTones.CreateWave(name, 0.25);
            Assert(Peak(full) > 1000 && Math.Abs(Peak(full) * 0.25 - Peak(quiet)) < 2, "scales " + name);
            Assert(previousTone == null || previousTone.Length != full.Length, "distinct tones");
            previousTone = full;
        }

        Console.WriteLine("Host navigation, catalog request policy, alert message validation, and PCM tone checks passed.");
    }

    private static int Peak(byte[] wave)
    {
        using (var pcm = new BinaryReader(new MemoryStream(wave)))
        {
            Assert(new string(pcm.ReadChars(4)) == "RIFF", "valid RIFF header");
            Assert(pcm.ReadInt32() == wave.Length - 8, "RIFF length");
            Assert(new string(pcm.ReadChars(8)) == "WAVEfmt ", "WAVE format marker");
            Assert(pcm.ReadInt32() == 16 && pcm.ReadInt16() == 1, "PCM format");
            Assert(pcm.ReadInt16() == 1 && pcm.ReadInt32() == 22050, "mono samples at 22.05 kHz");
            pcm.BaseStream.Position = 34;
            Assert(pcm.ReadInt16() == 16, "16-bit samples");
            Assert(new string(pcm.ReadChars(4)) == "data" && pcm.ReadInt32() == wave.Length - 44, "data length");
            int peak = 0;
            while (pcm.BaseStream.Position < pcm.BaseStream.Length)
            {
                peak = Math.Max(peak, Math.Abs((int)pcm.ReadInt16()));
            }
            return peak;
        }
    }

    private static void Assert(bool condition, string message)
    {
        if (!condition)
        {
            Console.Error.WriteLine("Failed: " + message);
            Environment.Exit(1);
        }
    }
}
