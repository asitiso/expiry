using System;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

internal enum HostMessageKind
{
    Alert,
    StopAlert,
    StartupGet,
    StartupSet,
    ShowWeekly
}

internal sealed class HostMessage
{
    internal HostMessageKind Kind;
    internal string Sound;
    internal double Volume;
    internal int Repeat;
    internal bool Enabled;
}

internal static class HostPolicy
{
    private const string AppOrigin = "https://asitiso.github.io";
    internal const string DashboardUrl = AppOrigin + "/expiry/?desktop=1";
    internal const string CatalogUrlFilter = AppOrigin + "/expiry/catalog/*";
    private static readonly Regex CatalogPath = new Regex(@"\A/expiry/catalog/([0-9]{7}\.json)\z", RegexOptions.CultureInvariant);

    internal static bool AllowsDocument(string address)
    {
        Uri uri;
        return TryTrustedOrigin(address, out uri)
            && (uri.AbsolutePath == "/expiry/" || uri.AbsolutePath == "/expiry/index.html");
    }

    internal static string CatalogShard(string address, string method)
    {
        Uri uri;
        if (method != "GET" || !TryTrustedOrigin(address, out uri) || uri.Query.Length != 0 || uri.Fragment.Length != 0)
        {
            return null;
        }

        Match match = CatalogPath.Match(uri.AbsolutePath);
        return match.Success ? match.Groups[1].Value : null;
    }

    private static bool TryTrustedOrigin(string address, out Uri uri)
    {
        return Uri.TryCreate(address, UriKind.Absolute, out uri)
            && uri.Scheme == Uri.UriSchemeHttps
            && uri.Host == "asitiso.github.io"
            && uri.IsDefaultPort
            && uri.UserInfo.Length == 0;
    }

    internal static HostMessage ReadMessage(string source, string json)
    {
        const int maxMessageLength = 256;
        if (!AllowsDocument(source) || string.IsNullOrEmpty(json) || json.Length > maxMessageLength)
        {
            return null;
        }

        IDictionary<string, object> fields;
        try
        {
            var serializer = new JavaScriptSerializer { MaxJsonLength = maxMessageLength, RecursionLimit = 4 };
            fields = serializer.DeserializeObject(json) as IDictionary<string, object>;
        }
        catch (ArgumentException)
        {
            return null;
        }
        catch (InvalidOperationException)
        {
            return null;
        }

        object type;
        if (fields == null || !fields.TryGetValue("type", out type))
        {
            return null;
        }
        switch (type as string)
        {
            case "expiry-alert":
                return ReadAlert(fields);
            case "expiry-alert-stop":
                return fields.Count == 1 ? new HostMessage { Kind = HostMessageKind.StopAlert } : null;
            case "expiry-startup-get":
                return fields.Count == 1 ? new HostMessage { Kind = HostMessageKind.StartupGet } : null;
            case "expiry-startup-set":
                object enabled;
                return fields.Count == 2 && fields.TryGetValue("enabled", out enabled) && enabled is bool
                    ? new HostMessage { Kind = HostMessageKind.StartupSet, Enabled = (bool)enabled }
                    : null;
            case "expiry-show-weekly":
                return fields.Count == 1 ? new HostMessage { Kind = HostMessageKind.ShowWeekly } : null;
            default:
                return null;
        }
    }

    private static HostMessage ReadAlert(IDictionary<string, object> fields)
    {
        object tone;
        object level;
        if (fields.Count < 3 || fields.Count > 4
            || !fields.TryGetValue("sound", out tone) || !fields.TryGetValue("volume", out level))
        {
            return null;
        }

        string name = tone as string;
        if (name != "beep" && name != "chime" && name != "bell" && name != "digital"
            && name != "marimba" && name != "soft" && name != "pulse" && name != "bright")
        {
            return null;
        }
        if (!(level is int || level is long || level is decimal || level is double))
        {
            return null;
        }

        double value = Convert.ToDouble(level);
        if (!(value >= 0 && value <= 1))
        {
            return null;
        }
        int repeat = 1;
        if (fields.Count == 4)
        {
            object count;
            if (!fields.TryGetValue("repeat", out count) || !(count is int) || (int)count < 1 || (int)count > 5)
            {
                return null;
            }
            repeat = (int)count;
        }
        return new HostMessage { Kind = HostMessageKind.Alert, Sound = name, Volume = value, Repeat = repeat };
    }
}
