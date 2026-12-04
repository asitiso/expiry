using System;
using System.Collections.Generic;
using System.Web.Script.Serialization;

internal static class HostPolicy
{
    internal const string DashboardUrl = "https://asitiso.github.io/expiry/?desktop=1";

    internal static bool AllowsDocument(string address)
    {
        Uri uri;
        return Uri.TryCreate(address, UriKind.Absolute, out uri)
            && uri.Scheme == Uri.UriSchemeHttps
            && uri.Host == "asitiso.github.io"
            && uri.IsDefaultPort
            && uri.UserInfo.Length == 0
            && (uri.AbsolutePath == "/expiry/" || uri.AbsolutePath == "/expiry/index.html");
    }

    internal static bool TryReadAlert(string source, string json, out string sound, out double volume)
    {
        const int maxMessageLength = 256;
        sound = null;
        volume = 0;
        if (!AllowsDocument(source) || string.IsNullOrEmpty(json) || json.Length > maxMessageLength)
        {
            return false;
        }

        IDictionary<string, object> fields;
        try
        {
            var serializer = new JavaScriptSerializer { MaxJsonLength = maxMessageLength, RecursionLimit = 4 };
            fields = serializer.DeserializeObject(json) as IDictionary<string, object>;
        }
        catch (ArgumentException)
        {
            return false;
        }
        catch (InvalidOperationException)
        {
            return false;
        }

        object kind;
        object tone;
        object level;
        if (fields == null || fields.Count != 3
            || !fields.TryGetValue("type", out kind) || (kind as string) != "expiry-alert"
            || !fields.TryGetValue("sound", out tone) || !fields.TryGetValue("volume", out level))
        {
            return false;
        }

        string name = tone as string;
        if (name != "beep" && name != "chime" && name != "bell")
        {
            return false;
        }
        if (!(level is int || level is long || level is decimal || level is double))
        {
            return false;
        }

        double value = Convert.ToDouble(level);
        if (!(value >= 0 && value <= 1))
        {
            return false;
        }
        sound = name;
        volume = value;
        return true;
    }
}
