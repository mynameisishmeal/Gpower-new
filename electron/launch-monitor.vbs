Option Explicit

Dim sh, psPath, cfgPath, cmd

If WScript.Arguments.Count < 2 Then
  WScript.Quit 1
End If

psPath = WScript.Arguments(0)
cfgPath = WScript.Arguments(1)

Set sh = CreateObject("WScript.Shell")
cmd = "powershell.exe -STA -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & psPath & """ -ConfigPath """ & cfgPath & """"
sh.Run cmd, 0, False
