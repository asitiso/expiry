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

        const string beep = "{\"type\":\"expiry-alert\",\"sound\":\"beep\",\"volume\":0.35}";
        const string startupGet = "{\"type\":\"expiry-startup-get\"}";
        const string startupSet = "{\"type\":\"expiry-startup-set\",\"enabled\":true}";
        const string weekly = "{\"type\":\"expiry-show-weekly\"}";
        const string stop = "{\"type\":\"expiry-alert-stop\"}";
        HostMessage stopMessage = HostPolicy.ReadMessage(trusted, stop);
        Assert(stopMessage != null && stopMessage.Kind == HostMessageKind.StopAlert, "trusted stop request accepted");
        Assert(HostPolicy.ReadMessage(trusted, "{\"type\":\"expiry-alert-stop\",\"extra\":true}") == null, "stop rejects extra fields");
        Assert(HostPolicy.ReadMessage("https://example.com/expiry/", stop) == null, "stop rejects an untrusted source");
        HostMessage alert = HostPolicy.ReadMessage(trusted, beep);
        Assert(alert != null && alert.Kind == HostMessageKind.Alert, "trusted beep accepted");
        Assert(alert.Sound == "beep" && Math.Abs(alert.Volume - 0.35) < 0.00001 && alert.Repeat == 1,
            "legacy alert preserves tone and volume and plays once");
        Assert(HostPolicy.ReadMessage(trusted, beep.Replace("0.35", "0")).Volume == 0, "zero volume accepted");
        Assert(HostPolicy.ReadMessage(trusted, beep.Replace("0.35", "1")).Volume == 1, "full volume accepted");
        Assert(HostPolicy.ReadMessage(trusted, startupGet).Kind == HostMessageKind.StartupGet, "startup handshake accepted");
        Assert(HostPolicy.ReadMessage(trusted, startupSet).Enabled, "startup enable accepted");
        Assert(!HostPolicy.ReadMessage(trusted, startupSet.Replace("true", "false")).Enabled, "startup opt-out accepted");
        Assert(HostPolicy.ReadMessage(trusted, weekly).Kind == HostMessageKind.ShowWeekly, "weekly foreground request accepted");
        foreach (string valid in new[] { beep, startupGet, startupSet, weekly, stop })
        {
            Assert(HostPolicy.ReadMessage("https://asitiso.github.io/", valid) == null, "checks message source");
        }
        foreach (string invalid in new[] {
            null, "{", "[]", new string(' ', 300) + beep, beep.Replace("expiry-alert", "notify"),
            beep.Replace("beep", "other"), beep.Replace("0.35", "\"0.35\""), beep.Replace("0.35", "true"),
            beep.Replace("0.35", "-0.1"), beep.Replace("0.35", "1.1"), beep.Replace("0.35", "1e10000"),
            beep.Replace("0.35", "[0.35]"), beep.Replace("\"type\"", "\"other\""),
            beep.Replace("0.35", "0.35,\"extra\":true"), startupSet.Replace("true", "\"true\""),
            startupSet.Replace("true", "1"), startupSet.Replace(",\"enabled\":true", ""),
            startupSet.Replace("true", "true,\"extra\":true"), startupGet.Replace("}", ",\"enabled\":true}"),
            weekly.Replace("}", ",\"extra\":true}")
        })
        {
            Assert(HostPolicy.ReadMessage(trusted, invalid) == null, "rejects malformed input " + invalid);
        }
        foreach (string invalid in new[] { "0", "6", "-1", "1.2", "true", "null", "\"2\"", "2,\"extra\":true" })
        {
            Assert(HostPolicy.ReadMessage(trusted, beep.Replace("}", ",\"repeat\":" + invalid + "}")) == null,
                "rejects invalid repeat " + invalid);
        }

        byte[] previousTone = null;
        foreach (string name in new[] { "beep", "chime", "bell", "digital", "marimba", "soft", "pulse", "bright" })
        {
            HostMessage repeated = HostPolicy.ReadMessage(trusted, beep.Replace("beep", name).Replace("}", ",\"repeat\":5}"));
            Assert(repeated != null && repeated.Sound == name && repeated.Repeat == 5, "accepts " + name + " five times");
            byte[] full = AlertTones.CreateWave(name, 1, 1);
            byte[] quiet = AlertTones.CreateWave(name, 0.25, 1);
            Assert(Peak(full) > 1000 && Math.Abs(Peak(full) * 0.25 - Peak(quiet)) < 2, "scales " + name);
            Assert(previousTone == null || previousTone.Length != full.Length, "distinct tones");
            previousTone = full;

            byte[] five = AlertTones.CreateWave(name, 1, 5);
            int noteBytes = full.Length - 44;
            const int gapBytes = 14112; // 320 ms at 22,050 samples/second and 2 bytes/sample.
            Assert(five.Length == 44 + noteBytes * 5 + gapBytes * 4 && Peak(five) == Peak(full), "repeat duration and volume");
            for (int index = 0; index < 5; index++)
            {
                int start = 44 + index * (noteBytes + gapBytes);
                for (int offset = 0; offset < noteBytes; offset++)
                {
                    Assert(five[start + offset] == full[44 + offset], "repeats same native tone");
                }
                if (index != 4)
                {
                    for (int offset = 0; offset < gapBytes; offset++)
                    {
                        Assert(five[start + noteBytes + offset] == 0, "repeat gap is silent");
                    }
                }
            }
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
