$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$assets = Join-Path $PSScriptRoot 'assets'
New-Item -ItemType Directory -Force -Path $assets | Out-Null
$material = Invoke-RestMethod 'https://api.polyhaven.com/files/metal_plate_02'
$studio = Invoke-RestMethod 'https://api.polyhaven.com/files/studio_small_03'
$downloads = @{
    'albedo.jpg' = $material.Diffuse.'4k'.jpg
    'normal.jpg' = $material.nor_gl.'4k'.jpg
    'arm.jpg' = $material.arm.'4k'.jpg
    'studio.hdr' = $studio.hdri.'2k'.hdr
}
foreach ($name in $downloads.Keys) {
    $source = $downloads[$name]
    $path = Join-Path $assets $name
    if ((Test-Path -LiteralPath $path) -and (Get-FileHash -Algorithm MD5 -LiteralPath $path).Hash -eq $source.md5) { continue }
    Invoke-WebRequest -Uri $source.url -OutFile ($path + '.download')
    if ((Get-FileHash -Algorithm MD5 -LiteralPath ($path + '.download')).Hash -ne $source.md5) { throw "Checksum mismatch: $name" }
    Move-Item -LiteralPath ($path + '.download') -Destination $path -Force
}
