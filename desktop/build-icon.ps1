param([Parameter(Mandatory)][string]$Source, [Parameter(Mandatory)][string]$Destination)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$image = [Drawing.Image]::FromFile($Source)
$frames = @(16, 32, 48, 64, 128, 256) | ForEach-Object {
    $side = $_
    $bitmap = [Drawing.Bitmap]::new($side, $side, [Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $graphics = [Drawing.Graphics]::FromImage($bitmap)
    $graphics.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $factor = $side / [Math]::Max($image.Width, $image.Height)
    $width = [int][Math]::Round($image.Width * $factor)
    $height = [int][Math]::Round($image.Height * $factor)
    $graphics.DrawImage($image, [Drawing.Rectangle]::new([int](($side-$width)/2), [int](($side-$height)/2), $width, $height))
    $buffer = [IO.MemoryStream]::new()
    $bitmap.Save($buffer, [Drawing.Imaging.ImageFormat]::Png)
    [pscustomobject]@{ Side = $side; Bytes = $buffer.ToArray() }
    $buffer.Dispose()
    $graphics.Dispose()
    $bitmap.Dispose()
}
$image.Dispose()
$writer = [IO.BinaryWriter]::new([IO.File]::Create($Destination))
try {
    $writer.Write([uint16]0)
    $writer.Write([uint16]1)
    $writer.Write([uint16]$frames.Count)
    $offset = 6 + 16 * $frames.Count
    foreach ($frame in $frames) {
        $size = [byte]($frame.Side % 256)
        $writer.Write($size)
        $writer.Write($size)
        $writer.Write([uint16]0)
        $writer.Write([uint16]1)
        $writer.Write([uint16]32)
        $writer.Write([uint32]$frame.Bytes.Length)
        $writer.Write([uint32]$offset)
        $offset += $frame.Bytes.Length
    }
    foreach ($frame in $frames) { $writer.Write([byte[]]$frame.Bytes) }
} finally { $writer.Dispose() }
