' Project Nexus — Zero-Console Silent Launcher
' Launches native Nexus.exe (WebView2 Obsidian Desktop Shell) or falls back to Launch-Nexus.ps1 cleanly.
Option Explicit

Dim fso, shell, scriptDir, exePath, ps1Path, cmd
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
exePath = fso.BuildPath(scriptDir, "desktop\NexusApp\bin\Nexus.exe")
ps1Path = fso.BuildPath(scriptDir, "Launch-Nexus.ps1")

If fso.FileExists(exePath) Then
    shell.CurrentDirectory = scriptDir
    shell.Run """" & exePath & """", 1, False
Else
    cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & ps1Path & """"
    shell.Run cmd, 0, False
End If
