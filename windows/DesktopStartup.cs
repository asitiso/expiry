using System;
using System.IO;
using Microsoft.Win32;

internal sealed class DesktopStartup
{
    internal const string Argument = "--startup";
    private const string EntryName = "ExpiryManager";
    private const string Initialized = "StartupInitialized";
    private readonly string command;
    private readonly string runPath;
    private readonly string preferencesPath;

    internal DesktopStartup(string executable,
        string runPath = @"Software\Microsoft\Windows\CurrentVersion\Run",
        string preferencesPath = @"Software\ExpiryManager")
    {
        command = "\"" + executable + "\" " + Argument;
        this.runPath = runPath;
        this.preferencesPath = preferencesPath;
    }

    internal bool IsEnabled()
    {
        return string.Equals(ReadCommand(), command, StringComparison.OrdinalIgnoreCase);
    }

    internal void Initialize()
    {
        using (RegistryKey preferences = Registry.CurrentUser.CreateSubKey(preferencesPath))
        {
            bool firstLaunch = preferences.GetValue(Initialized) == null;
            string existing = ReadCommand();
            if (firstLaunch || (existing != null && !string.Equals(existing, command, StringComparison.OrdinalIgnoreCase)))
            {
                WriteRegistration(true);
                preferences.SetValue(Initialized, 1, RegistryValueKind.DWord);
            }
        }
    }

    internal void SetEnabled(bool enabled)
    {
        using (RegistryKey preferences = Registry.CurrentUser.CreateSubKey(preferencesPath))
        {
            preferences.SetValue(Initialized, 1, RegistryValueKind.DWord);
        }
        WriteRegistration(enabled);
    }

    private string ReadCommand()
    {
        using (RegistryKey run = Registry.CurrentUser.OpenSubKey(runPath))
        {
            return run == null ? null : run.GetValue(EntryName) as string;
        }
    }

    private void WriteRegistration(bool enabled)
    {
        if (enabled && command.Length > 260)
        {
            throw new IOException("The Windows Run command exceeds 260 characters.");
        }
        using (RegistryKey run = Registry.CurrentUser.CreateSubKey(runPath))
        {
            if (enabled)
            {
                run.SetValue(EntryName, command, RegistryValueKind.String);
            }
            else
            {
                run.DeleteValue(EntryName, false);
            }
        }
    }
}
