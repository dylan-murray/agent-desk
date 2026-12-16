[Setup]
AppName=Agent Desk Windows Preview
AppVersion={#Version}
AppId=AgentDeskWindowsTerminalPreview
DefaultDirName={localappdata}\Programs\Agent Desk Windows Preview
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=..\out
OutputBaseFilename=AgentDeskTerminalPreview
Compression=zip
UninstallDisplayIcon={app}\AgentDeskPreview.exe
[Files]
Source: "..\out\preview\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion
[Icons]
Name: "{userprograms}\Agent Desk Windows Preview"; Filename: "{app}\AgentDeskPreview.exe"
