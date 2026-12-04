using System;
using System.IO;
using System.Text;

internal static class AlertTones
{
    private const int SampleRate = 22050;
    private const double RepeatGap = 0.32;

    private enum ToneShape { Sine, Bell, Mallet, Bright }

    internal static byte[] CreateWave(string name, double volume, int repeat)
    {
        if (repeat < 1 || repeat > 5)
        {
            throw new ArgumentOutOfRangeException("repeat");
        }
        var samples = new MemoryStream();
        using (var pcm = new BinaryWriter(samples))
        {
            WritePattern(pcm, name, volume);
        }

        byte[] data = samples.ToArray();
        byte[] silence = Silence(RepeatGap);
        int dataLength = data.Length * repeat + silence.Length * (repeat - 1);
        using (var wave = new MemoryStream())
        using (var header = new BinaryWriter(wave))
        {
            header.Write(Encoding.ASCII.GetBytes("RIFF"));
            header.Write(36 + dataLength);
            header.Write(Encoding.ASCII.GetBytes("WAVEfmt "));
            header.Write(16);
            header.Write((short)1);
            header.Write((short)1);
            header.Write(SampleRate);
            header.Write(SampleRate * sizeof(short));
            header.Write((short)sizeof(short));
            header.Write((short)16);
            header.Write(Encoding.ASCII.GetBytes("data"));
            header.Write(dataLength);
            for (int play = 0; play < repeat; play++)
            {
                if (play != 0)
                {
                    header.Write(silence);
                }
                header.Write(data);
            }
            return wave.ToArray();
        }
    }

    private static void WritePattern(BinaryWriter pcm, string name, double volume)
    {
        switch (name)
        {
            case "beep":
                WriteTone(pcm, 988, 0.15, volume * 0.65);
                break;
            case "chime":
                WriteTone(pcm, 784, 0.15, volume * 0.60);
                pcm.Write(Silence(0.025));
                WriteTone(pcm, 1047, 0.23, volume * 0.62);
                break;
            case "bell":
                WriteTone(pcm, 660, 0.42, volume * 0.62, ToneShape.Bell);
                break;
            case "digital":
                WriteTone(pcm, 1047, 0.075, volume * 0.56, ToneShape.Bright);
                pcm.Write(Silence(0.040));
                WriteTone(pcm, 1568, 0.090, volume * 0.55, ToneShape.Bright);
                break;
            case "marimba":
                WriteTone(pcm, 523, 0.12, volume * 0.73, ToneShape.Mallet);
                pcm.Write(Silence(0.015));
                WriteTone(pcm, 659, 0.10, volume * 0.73, ToneShape.Mallet);
                pcm.Write(Silence(0.015));
                WriteTone(pcm, 784, 0.18, volume * 0.69, ToneShape.Mallet);
                break;
            case "soft":
                WriteTone(pcm, 392, 0.24, volume * 0.43);
                pcm.Write(Silence(0.040));
                WriteTone(pcm, 523, 0.28, volume * 0.40);
                break;
            case "pulse":
                WriteTone(pcm, 750, 0.085, volume * 0.59);
                pcm.Write(Silence(0.045));
                WriteTone(pcm, 750, 0.085, volume * 0.59);
                pcm.Write(Silence(0.045));
                WriteTone(pcm, 750, 0.085, volume * 0.59);
                break;
            case "bright":
                WriteTone(pcm, 1047, 0.10, volume * 0.56, ToneShape.Bright);
                pcm.Write(Silence(0.025));
                WriteTone(pcm, 1319, 0.11, volume * 0.56, ToneShape.Bright);
                pcm.Write(Silence(0.025));
                WriteTone(pcm, 1760, 0.20, volume * 0.56, ToneShape.Bright);
                break;
            default:
                throw new ArgumentOutOfRangeException("name");
        }
    }

    private static byte[] Silence(double duration)
    {
        return new byte[(int)Math.Round(duration * SampleRate) * sizeof(short)];
    }

    private static void WriteTone(BinaryWriter pcm, double frequency, double duration, double volume, ToneShape shape = ToneShape.Sine)
    {
        int sampleCount = (int)Math.Round(duration * SampleRate);
        for (int sample = 0; sample < sampleCount; sample++)
        {
            double time = (double)sample / SampleRate;
            double phase = 2 * Math.PI * frequency * time;
            double fade = Math.Min(1, Math.Min(time, duration - time) / 0.012);
            double signal = Math.Sin(phase);
            switch (shape)
            {
                case ToneShape.Bell:
                    signal = (signal * 0.75 + Math.Sin(phase * 2.39) * 0.25) * Math.Exp(-8 * time);
                    break;
                case ToneShape.Mallet:
                    signal = (signal * 0.86 + Math.Sin(phase * 3.01) * 0.14) * Math.Exp(-12.5 * time);
                    break;
                case ToneShape.Bright:
                    signal = signal * 0.80 + Math.Sin(phase * 3) * 0.20;
                    break;
            }
            pcm.Write((short)Math.Round(short.MaxValue * volume * fade * signal));
        }
    }
}
