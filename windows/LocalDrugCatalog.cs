using System;
using System.IO;
using System.IO.Compression;

internal sealed class LocalDrugCatalog : IDisposable
{
    private readonly string path = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "DrugCatalog.zip");
    private ZipArchive archive;
    private bool openAttempted;

    // The WebView2 UI thread is the only reader of the archive. Responses own independent streams.
    internal MemoryStream ReadShard(string name)
    {
        try
        {
            if (!openAttempted)
            {
                openAttempted = true;
                archive = ZipFile.OpenRead(path);
            }

            ZipArchiveEntry entry = archive == null ? null : archive.GetEntry(name);
            if (entry == null)
            {
                return null;
            }

            using (Stream source = entry.Open())
            {
                var content = new MemoryStream((int)entry.Length);
                source.CopyTo(content);
                content.Position = 0;
                return content;
            }
        }
        catch (InvalidDataException)
        {
            return null;
        }
        catch (IOException)
        {
            return null;
        }
        catch (UnauthorizedAccessException)
        {
            return null;
        }
    }

    public void Dispose()
    {
        if (archive != null)
        {
            archive.Dispose();
        }
    }
}
