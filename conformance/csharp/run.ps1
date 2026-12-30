#requires -Version 7.4
$ErrorActionPreference = 'Stop'
$source = (Get-ChildItem -LiteralPath $PSScriptRoot -Filter '*.cs' -File).FullName
Add-Type -Path $source -ReferencedAssemblies System.Text.Json,System.Collections,System.Linq,System.Console,System.Text.RegularExpressions
[Runner]::Run((Resolve-Path (Join-Path $PSScriptRoot '../..')).Path)
