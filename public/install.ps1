# Astrid's bootstrap, PowerShell 5.1+. Run with -NoProfile -ExecutionPolicy Bypass.
# A child scope keeps irm | iex from changing the caller's error preference.
& {
    param([bool]$FileInvocation)
    $InstallerArgs = @($args)
    $ErrorActionPreference = 'Stop'
    $UvVersion = '0.11.32'
    $PythonVersion = '3.11.13'
    $InstallerRoot = Join-Path $env:LOCALAPPDATA 'Astrid Installer'
    $Bootstrap = Join-Path $InstallerRoot 'bootstrap'
    $LogDir = Join-Path $env:LOCALAPPDATA 'Astrid Runtime\logs'
    $Log = Join-Path $LogDir 'install.log'
    $Temp = Join-Path ([IO.Path]::GetTempPath()) ('astrid-install-' + [Guid]::NewGuid().ToString('N'))
    $CoreFailure = $null
    $PreparationFailure = $null
    $LogReady = $false
    $NativeExitCode = 1
    # Plan 09-B3r: every target volume keeps this many bytes free beyond the
    # per-destination peaks and margins the manifest already states.
    $PreflightSafetyMarginBytes = 16777216
    # A refusal may leave only this log behind, never larger than this many bytes.
    $RefusalLogMaxBytes = 4096
    $Refusal = $null
    $Budgets = $null
    # Plan 09-B3r repair: irm | iex runs in the user's session, so every
    # process environment variable this bootstrap redirects is saved here and
    # restored in the finally block, whatever way the run ends.
    $SavedProcessEnvironment = @{}
    foreach ($Name in @('TEMP','TMP','UV_CACHE_DIR','PIP_CACHE_DIR','PYTHONPYCACHEPREFIX','npm_config_cache','ASTRID_INSTALL_VOLUME_BUDGETS')) {
        $SavedProcessEnvironment[$Name] = [Environment]::GetEnvironmentVariable($Name, [EnvironmentVariableTarget]::Process)
    }
    $CreatedDirectories = @()
    [Console]::WriteLine('Getting Astrid ready. The first time takes a few minutes.')

    # The readers run in .NET so stderr never becomes a PS 5.1 terminating
    # error, and progress bypasses the function's captured success output.
    function Invoke-InstallerCommand([string]$FilePath, [string[]]$Arguments, [switch]$LogOutput, [switch]$StreamOutput) {
        $Quoted = foreach ($Argument in $Arguments) {
            '"' + ([regex]::Replace($Argument, '(\\*)"', '$1$1\"') -replace '(\\+)$', '$1$1') + '"'
        }
        $Info = New-Object Diagnostics.ProcessStartInfo
        $Info.FileName = $FilePath
        $Info.Arguments = $Quoted -join ' '
        $Info.UseShellExecute = $false
        # A detached child would miss the console's Ctrl+C event on Windows.
        $Info.CreateNoWindow = $false
        $Info.RedirectStandardOutput = $true
        $Info.RedirectStandardError = $true
        $Info.StandardOutputEncoding = [Text.UTF8Encoding]::new($false)
        $Info.StandardErrorEncoding = [Text.UTF8Encoding]::new($false)
        return [AstridInstallerProcessV4]::Run($Info, $Log, $LogOutput.IsPresent, $StreamOutput.IsPresent)
    }

    function Initialize-PrivateDirectory([string]$Path) {
        if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
            [IO.Directory]::CreateDirectory($Path) | Out-Null
            return
        }
        $Sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
        [AstridInstallerDirectoryV1]::Create($Path, "O:${Sid}D:P(A;OICI;FA;;;${Sid})(A;OICI;FA;;;SY)")
        $Attributes = (Get-Item -Force -LiteralPath $Path).Attributes
        if (($Attributes -band [IO.FileAttributes]::ReparsePoint) -or -not ($Attributes -band [IO.FileAttributes]::Directory)) {
            throw 'Astrid directories must be directories without reparse points.'
        }
        $Acl = Get-Acl -LiteralPath $Path
        if ($Acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $Sid -or
            -not $Acl.AreAccessRulesProtected -or $Acl.Sddl -match '\((?!A;)') {
            throw 'Astrid directories require a protected owner/SYSTEM DACL.'
        }
        $OwnerAccess = $false
        foreach ($Rule in $Acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
            if ($Rule.AccessControlType -ne [Security.AccessControl.AccessControlType]::Allow -or
                $Rule.IdentityReference.Value -notin @($Sid, 'S-1-5-18')) {
                throw 'Astrid directories require a protected owner/SYSTEM DACL.'
            }
            if ($Rule.IdentityReference.Value -eq $Sid -and
                -not ($Rule.PropagationFlags -band [Security.AccessControl.PropagationFlags]::InheritOnly)) { $OwnerAccess = $true }
        }
        if (-not $OwnerAccess) { throw 'Astrid directories require owner access.' }
    }

    # Plan 09-B3r (a): measure every volume the install will write to. The
    # organization-policy gate needs the admitted log directory first, so the
    # Astrid directories precede this measurement; a refusal removes the ones
    # this run created and leaves only the bounded refusal log.
    function Get-VolumeFree([string]$Path) {
        $Full = [IO.Path]::GetFullPath($Path)
        $Root = [IO.Path]::GetPathRoot($Full)
        if ([string]::IsNullOrEmpty($Root)) { throw "Astrid could not determine the volume for $Path." }
        $Drive = [IO.DriveInfo]::new($Root)
        if (-not $Drive.IsReady) { throw "Astrid could not measure the free space on $Root." }
        return @{ Root = $Root; Free = [int64]$Drive.AvailableFreeSpace; Path = $Full }
    }

    function Get-TreeBytes([string]$Path) {
        if (-not (Test-Path -LiteralPath $Path)) { return [int64]0 }
        $Sum = (Get-ChildItem -LiteralPath $Path -Recurse -File -Force -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum
        if ($null -eq $Sum) { return [int64]0 }
        return [int64]$Sum
    }

    function Get-VolumeUsed([string]$Root) {
        $Total = [int64]0
        if ($script:StageMount -eq $Root) { $Total += Get-TreeBytes $Staging }
        if ($script:BootstrapMount -eq $Root) {
            $Growth = (Get-TreeBytes $Bootstrap) - $script:BaselineBootstrap
            if ($Growth -gt 0) { $Total += $Growth }
        }
        if ($script:LogMount -eq $Root) {
            $Growth = (Get-TreeBytes $Log) - $script:BaselineLog
            if ($Growth -gt 0) { $Total += $Growth }
        }
        return $Total
    }

    function Get-CapacityTarget {
        if ([Environment]::OSVersion.Platform -eq [PlatformID]::Win32NT) { return 'windows-x64' }
        $Arm64 = $false
        try { $Arm64 = [Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString() -eq 'Arm64' } catch { }
        if ($IsMacOS) { if ($Arm64) { return 'macos-arm64' } return 'macos-x64' }
        if ($Arm64) { return 'linux-arm64' }
        return 'linux-x64'
    }

    # Each manifest allocation class is charged to the volume that will hold it.
    function Get-DestinationRoot([string]$Name) {
        if ($Name -eq 'program') {
            if ($script:RootArgument) { return $script:RootArgument }
            return $env:LOCALAPPDATA
        }
        if ($Name -eq 'packs') {
            if ($script:DataRootArgument) { return $script:DataRootArgument }
            return $env:LOCALAPPDATA
        }
        if ($Name -eq 'python') { return $env:LOCALAPPDATA }
        return [IO.Path]::GetTempPath()
    }

    function Write-RefusalLog([string]$Message) {
        try {
            if (-not (Test-Path -LiteralPath $LogDir)) { New-Item -ItemType Directory -Path $LogDir -Force | Out-Null }
            $Text = $Message + [Environment]::NewLine + "Details: $Log" + [Environment]::NewLine
            $Bytes = [Text.UTF8Encoding]::new($false).GetBytes($Text)
            if ($Bytes.Length -gt $RefusalLogMaxBytes) { $Bytes = $Bytes[0..($RefusalLogMaxBytes - 1)] }
            $Stream = [IO.FileStream]::new($Log, [IO.FileMode]::Append, [IO.FileAccess]::Write, [IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete)
            try { $Stream.Write($Bytes, 0, $Bytes.Length) } finally { $Stream.Dispose() }
            if ((Get-Item -LiteralPath $Log).Length -gt $RefusalLogMaxBytes) {
                $All = [IO.File]::ReadAllBytes($Log)
                [IO.File]::WriteAllBytes($Log, $All[($All.Length - $RefusalLogMaxBytes)..($All.Length - 1)])
            }
        } catch { }
    }

    function Invoke-Refusal([string]$Message) {
        $script:Refusal = $Message
        Write-RefusalLog $Message
        throw $Message
    }

    function Invoke-Preflight([string]$Json) {
        $Manifest = $Json | ConvertFrom-Json
        $Target = Get-CapacityTarget
        $Entry = $Manifest.capacity.targets.$Target
        if ($null -eq $Entry -or $null -eq $Entry.destinations) {
            $Why = if ($Entry.status -eq 'unmeasured') { 'has not measured disk space for this platform yet' } else { 'has no capacity record for this platform' }
            Invoke-Refusal "It couldn't determine how much disk space this install needs. The install manifest $Why."
        }
        $Needs = @{}
        foreach ($Name in @('program','python','uv_cache','npm_cache','browser_cache','temp','packs')) {
            $Peak = $Entry.destinations.$Name.peak_bytes
            if ($null -eq $Peak -or "$Peak" -notmatch '^[0-9]+$') {
                Invoke-Refusal "It couldn't determine how much disk space this install needs. The install manifest's capacity record for $Name is missing or malformed."
            }
            $Root = Get-DestinationRoot $Name
            if (-not $Needs.ContainsKey($Root)) { $Needs[$Root] = [int64]0 }
            $Needs[$Root] = [int64]$Needs[$Root] + [int64]$Peak
        }
        if (-not $Needs.ContainsKey($LogDir)) { $Needs[$LogDir] = [int64]0 }
        $Volumes = @{}
        foreach ($Root in @($Needs.Keys)) {
            try { $Volume = Get-VolumeFree $Root }
            catch { Invoke-Refusal "It couldn't measure the free space on a volume it needs to write to ($Root). Astrid refuses to install when it cannot measure every target volume." }
            if (-not $Volumes.ContainsKey($Volume.Root)) { $Volumes[$Volume.Root] = @{ Free = $Volume.Free; Need = [int64]0; Path = $Volume.Path } }
            $Volumes[$Volume.Root].Need = [int64]$Volumes[$Volume.Root].Need + $Needs[$Root]
        }
        $Report = ''
        $Short = $false
        foreach ($Root in @($Volumes.Keys)) {
            $Total = [int64]$Volumes[$Root].Need + [int64]$PreflightSafetyMarginBytes
            if ([int64]$Volumes[$Root].Free -lt $Total) { $Short = $true }
            $Report += [Environment]::NewLine + "  $Root needs $Total bytes; $($Volumes[$Root].Free) bytes available."
        }
        if ($Short) { Invoke-Refusal "This computer doesn't have enough free disk space to install Astrid:$Report" }
        $script:BaselineBootstrap = Get-TreeBytes $Bootstrap
        $script:BaselineLog = Get-TreeBytes $Log
        $script:Budgets = $Volumes
    }

    # Plan 09-B3r (d): re-measure at defined steps. A single child-process write
    # that crosses the budget between two checkpoints is not seen until the next
    # one, and space other processes take on the volume is not measured at all.
    function Assert-VolumeBudget {
        if ($null -eq $script:Budgets) { return }
        foreach ($Root in @($script:Budgets.Keys)) {
            $Budget = [int64]$script:Budgets[$Root].Need + [int64]$PreflightSafetyMarginBytes
            $Used = Get-VolumeUsed $Root
            if ([int64]$Used -gt $Budget) {
                Invoke-Refusal "The install used more disk space than planned on ${Root}: the plan allowed $Budget bytes and the install had used $Used bytes."
            }
        }
    }

    try {
        if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') {
            $PreparationFailure = 'Astrid does not support Windows ARM64 yet.'
            throw $PreparationFailure
        }
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        if (-not ('AstridInstallerDirectoryV1' -as [type])) {
            Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class AstridInstallerDirectoryV1 {
    [StructLayout(LayoutKind.Sequential)]
    private struct Attributes { public int Length; public IntPtr Descriptor; public int Inherit; }
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool ConvertStringSecurityDescriptorToSecurityDescriptorW(string sddl, uint revision, out IntPtr descriptor, IntPtr size);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CreateDirectoryW(string path, ref Attributes attributes);
    [DllImport("kernel32.dll")]
    private static extern IntPtr LocalFree(IntPtr memory);
    public static void Create(string path, string sddl) {
        IntPtr descriptor;
        if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl, 1, out descriptor, IntPtr.Zero)) throw new Win32Exception(Marshal.GetLastWin32Error());
        try {
            var attributes = new Attributes { Length = Marshal.SizeOf(typeof(Attributes)), Descriptor = descriptor };
            if (!CreateDirectoryW(path, ref attributes)) {
                int error = Marshal.GetLastWin32Error();
                if (error != 183) throw new Win32Exception(error);
            }
        } finally { LocalFree(descriptor); }
    }
}
'@
        }
        # Only Astrid-owned roots get private ACLs; LOCALAPPDATA is untouched.
        foreach ($Directory in @((Split-Path $Bootstrap), $Bootstrap, (Split-Path $LogDir), $LogDir, $Temp)) {
            # The log directory survives a refusal: it holds the bounded refusal log.
            if ($Directory -ne $LogDir -and $Directory -ne (Split-Path $LogDir) -and -not (Test-Path -LiteralPath $Directory)) { $CreatedDirectories += $Directory }
            Initialize-PrivateDirectory $Directory
        }
        # Plan 09-B3r (b): every temporary and cache write stays in this run's
        # staging directory, which the finally block removes.
        $Staging = Join-Path $Temp 'stage'
        [IO.Directory]::CreateDirectory($Staging) | Out-Null
        $env:TEMP = $Staging
        $env:TMP = $Staging
        $env:UV_CACHE_DIR = Join-Path $Staging 'uv-cache'
        $env:PIP_CACHE_DIR = Join-Path $Staging 'pip-cache'
        $env:PYTHONPYCACHEPREFIX = Join-Path $Staging 'pycache'
        $env:npm_config_cache = Join-Path $Staging 'npm-cache'
        $script:StageMount = (Get-VolumeFree $Staging).Root
        $script:BootstrapMount = (Get-VolumeFree $Bootstrap).Root
        $script:LogMount = (Get-VolumeFree $LogDir).Root
        $LogReady = $true
        $Policy = Get-ExecutionPolicy -List
        $Enforced = $Policy | Where-Object { $_.Scope -in @('MachinePolicy','UserPolicy') -and $_.ExecutionPolicy -in @('Restricted','AllSigned') }
        if ($Enforced) {
            throw 'An organization execution policy may block setup. Process-level Bypass cannot override Group Policy; ask your administrator to allow the Astrid installer.'
        }
        if (-not ('AstridInstallerProcessV4' -as [type])) {
            Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.IO;
using System.Text;
public sealed class AstridInstallerProcessV4 {
    private static readonly string[] FailureMarkers = new string[] {
        "Astrid couldn't finish. Your work is kept."
    };
    public int ExitCode;
    public string Output;
    public bool FailureDisplayed;
    public static int FindFailureStart(string text) {
        int found = -1;
        foreach (string marker in FailureMarkers) {
            int index = text.IndexOf(marker, StringComparison.Ordinal);
            if (index >= 0 && (found < 0 || index < found)) found = index;
        }
        return found;
    }
    private static void AppendLog(string log, string text) {
        using (var stream = new FileStream(log, FileMode.Append, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete))
        using (var writer = new StreamWriter(stream, new UTF8Encoding(false))) {
            writer.Write(text);
        }
    }
    public static AstridInstallerProcessV4 Run(ProcessStartInfo info, string log, bool logOutput, bool streamOutput) {
        var output = new StringBuilder();
        var errors = new StringBuilder();
        var gate = new object();
        bool failurePending = false, interrupted = false, failureDisplayed = false;
        ConsoleCancelEventHandler onCancel = (sender, args) => { lock (gate) interrupted = true; };
        using (var process = new Process()) {
            process.StartInfo = info;
            process.OutputDataReceived += (sender, data) => {
                if (data.Data == null) return;
                lock (gate) {
                    output.AppendLine(data.Data);
                    if (Array.IndexOf(FailureMarkers, data.Data) >= 0) failurePending = true;
                    // The final failure paragraph is thrown once by the caller.
                    if (streamOutput && !failurePending) Console.WriteLine(data.Data);
                }
            };
            process.ErrorDataReceived += (sender, data) => {
                if (data.Data != null) lock (gate) errors.AppendLine(data.Data);
            };
            Console.CancelKeyPress += onCancel;
            try {
                process.Start();
                try {
                    process.BeginOutputReadLine();
                    process.BeginErrorReadLine();
                } finally {
                    // The child shares our console and receives Ctrl+C itself.
                    // Keep its readers alive until cooperative recovery completes.
                    process.WaitForExit();
                    // The core opens this same log. Append only after it exits,
                    // so Windows sharing and independent file offsets cannot clash.
                    if (errors.Length > 0) AppendLog(log, errors.ToString());
                    if (logOutput) AppendLog(log, output.ToString());
                    // Ctrl+C can stop the PS pipeline before its catch can run.
                    if (streamOutput && interrupted && failurePending) {
                        string text = output.ToString();
                        Console.WriteLine(text.Substring(FindFailureStart(text)).TrimEnd());
                        failureDisplayed = true;
                    }
                }
                return new AstridInstallerProcessV4 { ExitCode = process.ExitCode, Output = output.ToString(), FailureDisplayed = failureDisplayed };
            } finally {
                Console.CancelKeyPress -= onCancel;
            }
        }
    }
}
'@
        }
        $Manifest = Join-Path $Staging 'manifest.json'
        $ManifestProvided = $false
        $script:RootArgument = $null
        $script:DataRootArgument = $null
        for ($Index = 0; $Index -lt $InstallerArgs.Count; $Index++) {
            $Argument = [string]$InstallerArgs[$Index]
            if ($Argument -ceq '--manifest') {
                if ($Index + 1 -ge $InstallerArgs.Count -or [string]::IsNullOrEmpty([string]$InstallerArgs[$Index + 1])) { throw 'A path is required after --manifest.' }
                $Manifest = [string]$InstallerArgs[$Index + 1]
                $ManifestProvided = $true
                $Index++
            } elseif ($Argument.StartsWith('--manifest=', [StringComparison]::Ordinal)) {
                $Manifest = $Argument.Substring('--manifest='.Length)
                if (-not $Manifest) { throw 'A path is required after --manifest.' }
                $ManifestProvided = $true
            } elseif ($Argument -ceq '--root') {
                if ($Index + 1 -ge $InstallerArgs.Count) { throw 'A path is required after --root.' }
                $script:RootArgument = [string]$InstallerArgs[$Index + 1]
                $Index++
            } elseif ($Argument.StartsWith('--root=', [StringComparison]::Ordinal)) {
                $script:RootArgument = $Argument.Substring('--root='.Length)
            } elseif ($Argument -ceq '--data-root') {
                if ($Index + 1 -ge $InstallerArgs.Count) { throw 'A path is required after --data-root.' }
                $script:DataRootArgument = [string]$InstallerArgs[$Index + 1]
                $Index++
            } elseif ($Argument.StartsWith('--data-root=', [StringComparison]::Ordinal)) {
                $script:DataRootArgument = $Argument.Substring('--data-root='.Length)
            }
        }
        # Plan 09-B3r (a): read the manifest into memory, so the measurement
        # happens before this run downloads a file or prepares any tool.
        $ManifestText = $null
        if (-not $ManifestProvided) {
            $ManifestUrl = if ($env:ASTRID_INSTALL_MANIFEST_URL) { $env:ASTRID_INSTALL_MANIFEST_URL } else { 'https://astrid.haus/install-manifest.json' }
            $Response = Invoke-WebRequest -UseBasicParsing $ManifestUrl
            if ($Response -and $Response.Content) {
                $ManifestText = if ($Response.Content -is [byte[]]) { [Text.Encoding]::UTF8.GetString($Response.Content) } else { [string]$Response.Content }
            }
        } else {
            $ManifestText = Get-Content -Raw -Encoding UTF8 $Manifest
        }
        if ($ManifestText -and -not ($InstallerArgs -contains '--uninstall')) {
            try { Invoke-Preflight $ManifestText }
            catch {
                foreach ($Directory in $CreatedDirectories) { Remove-Item -LiteralPath $Directory -Recurse -Force -ErrorAction SilentlyContinue }
                throw
            }
        }
        if (-not $ManifestProvided) {
            if ($ManifestText) {
                [IO.File]::WriteAllText($Manifest, $ManifestText, [Text.UTF8Encoding]::new($false))
            } else {
                Invoke-WebRequest -UseBasicParsing $ManifestUrl -OutFile $Manifest
                $ManifestText = Get-Content -Raw -Encoding UTF8 $Manifest
                if (-not ($InstallerArgs -contains '--uninstall')) {
                    try { Invoke-Preflight $ManifestText }
                    catch {
                        foreach ($Directory in $CreatedDirectories) { Remove-Item -LiteralPath $Directory -Recurse -Force -ErrorAction SilentlyContinue }
                        throw
                    }
                }
            }
        }
        $Pins = Get-Content -Raw -Encoding UTF8 $Manifest | ConvertFrom-Json
        if ($Pins.tools.uv.version -ne $UvVersion -or $Pins.tools.python.version -ne $PythonVersion) {
            throw 'The bootstrap and manifest tool pins disagree.'
        }
        $Uv = Join-Path $Bootstrap 'uv.exe'
        $InstallUv = -not (Test-Path $Uv)
        if (-not $InstallUv) {
            $FoundVersion = Invoke-InstallerCommand $Uv @('--version')
            if ($FoundVersion.ExitCode -ne 0) { throw 'The installed uv could not run.' }
            $VersionParts = $FoundVersion.Output.Trim() -split '\s+'
            $InstallUv = $VersionParts.Count -lt 2 -or $VersionParts[0] -ne 'uv' -or $VersionParts[1] -ne $UvVersion
        }
        if ($InstallUv) {
            $UvScript = Join-Path $Staging 'uv.ps1'
            Invoke-WebRequest -UseBasicParsing "https://astral.sh/uv/$UvVersion/install.ps1" -OutFile $UvScript
            $env:UV_UNMANAGED_INSTALL = $Bootstrap
            $env:UV_NO_MODIFY_PATH = '1'
            $PowerShellName = if ($PSEdition -eq 'Core') { 'pwsh.exe' } else { 'powershell.exe' }
            $PowerShell = Join-Path $PSHOME $PowerShellName
            $Result = Invoke-InstallerCommand $PowerShell @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',$UvScript) -LogOutput
            if ($Result.ExitCode -ne 0) { throw 'uv setup failed. Group Policy can override process-level execution-policy Bypass; see the log.' }
            Assert-VolumeBudget
        }
        $env:UV_PYTHON_INSTALL_DIR = Join-Path $Bootstrap 'python'
        $env:ASTRID_INSTALL_UV = $Uv
        # Plan 09-B3r: the same budgets the preflight computed, with the free
        # bytes each volume had when it was measured, for the core's own
        # preflight. -InputObject keeps a one-volume array an array.
        if ($null -ne $script:Budgets) {
            $VolumeBudgets = @(foreach ($Root in @($script:Budgets.Keys)) {
                [ordered]@{
                    mount = $Root
                    bytes = [int64]$script:Budgets[$Root].Need + [int64]$PreflightSafetyMarginBytes
                    free_at_start = [int64]$script:Budgets[$Root].Free
                }
            })
            $env:ASTRID_INSTALL_VOLUME_BUDGETS = ConvertTo-Json -InputObject $VolumeBudgets -Compress
        } else {
            # An uninstall never carries a budget, not even a stale array an
            # earlier install left in this session.
            $env:ASTRID_INSTALL_VOLUME_BUDGETS = $null
        }
        $Result = Invoke-InstallerCommand $Uv @('python','install',$PythonVersion,'--no-bin','--no-registry') -LogOutput
        if ($Result.ExitCode -ne 0) { throw 'uv could not prepare Python.' }
        Assert-VolumeBudget
        function Get-GitRequirement([string]$Name) {
            $Pin = $Pins.$Name
            $Sha = $Pin.sha
            if ($Sha -isnot [string] -or $Sha -cnotmatch '^[0-9a-f]{40}$') { throw "Invalid $Name source pin." }
            if ($null -eq $Pin.PSObject.Properties['repo']) {
                return "https://github.com/banodoco/astrid-$Name/archive/$Sha.tar.gz"
            }
            if ($Pin.repo -isnot [string] -or -not $Pin.repo) { throw 'Source repo must be an absolute local path or file:// URL.' }
            if ($Pin.repo.StartsWith('file://')) {
                $RepoAuthority = ($Pin.repo.Substring(7) -split '/', 2)[0]
                $RepoUrl = [Uri]$Pin.repo
                if (-not $RepoUrl.IsFile -or $RepoAuthority -cnotin @('', 'localhost') -or $RepoUrl.Query -or $RepoUrl.Fragment -or $Pin.repo.IndexOf('/', 7) -lt 0) {
                    throw 'Source file URL must refer to this computer.'
                }
                # .NET treats even localhost as UNC. Strip the validated local
                # authority before converting to this computer's native path.
                $LocalRepoUrl = [UriBuilder]::new($RepoUrl)
                $LocalRepoUrl.Host = ''
                $RepoPath = $LocalRepoUrl.Uri.LocalPath
            } else {
                $RepoPath = $Pin.repo
            }
            # Reject drive-relative paths, UNC shares and rooted paths without a
            # drive on Windows; only an absolute path on this computer is local.
            if (-not [IO.Path]::IsPathRooted($RepoPath) -or $RepoPath.StartsWith('\\')) { throw 'Source repo must be absolute and local.' }
            if ([IO.Path]::DirectorySeparatorChar -eq '\' -and $RepoPath -notmatch '^[A-Za-z]:[\\/]') { throw 'Source repo must include its drive.' }
            $RepoUrl = [Uri]::new([IO.Path]::GetFullPath($RepoPath))
            return 'git+' + $RepoUrl.AbsoluteUri + '@' + $Sha
        }
        $AgentRequirement = Get-GitRequirement 'agent'
        $Venv = Join-Path $Staging 'venv'
        $Result = Invoke-InstallerCommand $Uv @('venv',$Venv,'--python',$PythonVersion) -LogOutput
        if ($Result.ExitCode -ne 0) { throw 'The installer environment could not be prepared.' }
        $VenvPython = Join-Path $Venv 'Scripts/python.exe'
        $RuntimeRequirement = Get-GitRequirement 'runtime'
        $ClientRequirement = $RuntimeRequirement + '#subdirectory=packages/python'
        $Result = Invoke-InstallerCommand $Uv @('pip','install','--python',$VenvPython,'--no-deps',$RuntimeRequirement,$ClientRequirement,$AgentRequirement) -LogOutput
        if ($Result.ExitCode -ne 0) { throw 'The pinned Astrid packages could not be installed.' }
        Assert-VolumeBudget
        $RunArgs = @('run', '--no-project', '--python', $VenvPython, 'python','-u','-I','-X','utf8','-m','astrid','install')
        if (-not $ManifestProvided) { $RunArgs += @('--manifest', $Manifest) }
        $RunArgs += $InstallerArgs
        $Result = Invoke-InstallerCommand $Uv $RunArgs -StreamOutput
        $NativeExitCode = $Result.ExitCode
        $global:LASTEXITCODE = $NativeExitCode
        if ($Result.ExitCode -ne 0) {
            $FailureStart = [AstridInstallerProcessV4]::FindFailureStart($Result.Output)
            if ($FailureStart -ge 0) {
                $CoreFailure = $Result.Output.Substring($FailureStart).TrimEnd()
            }
            # The installer's run receipt (which ends with a Details line) has
            # already streamed and said what happened; add nothing after it.
            if ($Result.FailureDisplayed -or ($FailureStart -lt 0 -and $Result.Output -match '(?m)^Details: ')) {
                if ($FileInvocation) { exit $NativeExitCode }
                return
            }
            throw 'The Astrid installer did not finish; see the log.'
        }
        if ($InstallerArgs -contains '--uninstall') {
            # Run() has waited for uv and Python to exit. Their executables and
            # the core's lock are now closed, so the parent can remove them all.
            $InstallerRootRemoved = $false
            for ($CleanupAttempt = 0; $CleanupAttempt -lt 4; $CleanupAttempt++) {
                try {
                    Remove-Item -LiteralPath $InstallerRoot -Recurse -Force -ErrorAction Stop
                    $InstallerRootRemoved = $true
                    break
                } catch {
                    if ($CleanupAttempt -lt 3) { Start-Sleep -Milliseconds 500 }
                }
            }
            if (-not $InstallerRootRemoved) {
                [Console]::WriteLine("Astrid was uninstalled. Remove $InstallerRoot after closing this window.")
            }
        }
    } catch {
        if ($NativeExitCode -eq 0) { $NativeExitCode = 1 }
        $FailureMessage = $_.Exception.Message
        if (-not $script:Refusal) {
            try {
                if (-not $LogReady) { throw 'The installer log directory was not admitted.' }
                $ErrorText = ($_ | Out-String) + [Environment]::NewLine
                $ErrorBytes = [Text.UTF8Encoding]::new($false).GetBytes($ErrorText)
                $ErrorStream = [IO.FileStream]::new($Log, [IO.FileMode]::Append, [IO.FileAccess]::Write, [IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete)
                try { $ErrorStream.Write($ErrorBytes, 0, $ErrorBytes.Length) } finally { $ErrorStream.Dispose() }
            } catch { }
        }
        $Message = if ($script:Refusal) { "Astrid couldn't finish. Your work is kept.`n" + $script:Refusal + "`nDetails: $Log" } elseif ($CoreFailure) { $CoreFailure } elseif ($PreparationFailure) { $PreparationFailure } elseif (-not $LogReady) { $FailureMessage } else { "Astrid couldn't finish. Your work is kept.`nDetails: $Log" }
        $global:LASTEXITCODE = $NativeExitCode
        if ($FileInvocation) {
            [Console]::Error.WriteLine($Message)
            exit $NativeExitCode
        }
        # Throw instead of exit: irm | iex must never close the user's shell.
        throw $Message
    } finally {
        if ($null -ne $SavedProcessEnvironment) {
            foreach ($Name in @($SavedProcessEnvironment.Keys)) {
                [Environment]::SetEnvironmentVariable($Name, $SavedProcessEnvironment[$Name], [EnvironmentVariableTarget]::Process)
            }
        }
        Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $Temp
    }
} ([bool]$PSCommandPath -and $MyInvocation.MyCommand -is [Management.Automation.ExternalScriptInfo]) @args
