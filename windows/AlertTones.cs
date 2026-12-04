using System;
using System.IO;
using System.Text;

internal static class AlertTones
{
    private const int SampleRate = 22050;

    internal static byte[] CreateWave(string name, double volume)
    {
        var samples = new MemoryStream();
        using (var pcm = new BinaryWriter(samples))
        {
            switch (name)
            {
                case "beep":
                    WriteTone(pcm, 988, 0.15, volume * 0.65, false);
                    break;
                case "chime":
                    WriteTone(pcm, 784, 0.15, volume * 0.60, false);
                    WriteTone(pcm, 0, 0.025, 0, false);
                    WriteTone(pcm, 1047, 0.23, volume * 0.62, false);
                    break;
                case "bell":
                    WriteTone(pcm, 660, 0.42, volume * 0.62, true);
                    break;
                default:
                    throw new ArgumentOutOfRangeException("name");
            }
        }

        byte[] data = samples.ToArray();
        using (var wave = new MemoryStream())
        using (var header = new BinaryWriter(wave))
        {
            header.Write(Encoding.ASCII.GetBytes("RIFF"));
            header.Write(36 + data.Length);
            header.Write(Encoding.ASCII.GetBytes("WAVEfmt "));
            header.Write(16);
            header.Write((short)1);
            header.Write((short)1);
            header.Write(SampleRate);
            header.Write(SampleRate * sizeof(short));
            header.Write((short)sizeof(short));
            header.Write((short)16);
            header.Write(Encoding.ASCII.GetBytes("data"));
            header.Write(data.Length);
            header.Write(data);
            return wave.ToArray();
        }
    }

    private static void WriteTone(BinaryWriter pcm, double frequency, double duration, double volume, bool bell)
    {
        int sampleCount = (int)Math.Round(duration * SampleRate);
        for (int sample = 0; sample < sampleCount; sample++)
        {
            double time = (double)sample / SampleRate;
            double phase = 2 * Math.PI * frequency * time;
            double fade = Math.Min(1, Math.Min(time, duration - time) / 0.012);
            double signal = Math.Sin(phase);
            if (bell)
            {
                signal = (signal * 0.75 + Math.Sin(phase * 2.39) * 0.25) * Math.Exp(-8 * time);
            }
            pcm.Write((short)Math.Round(short.MaxValue * volume * fade * signal));
        }
    }
}
