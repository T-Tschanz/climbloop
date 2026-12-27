# A see-through window that stays on top, takes no focus and lets every click through.
# It only draws the lines it is sent over the pipe, and closes when the pipe does.
param([Parameter(Mandatory)][string]$Pipe)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase
Add-Type -Namespace ClimbLoop -Name Window -MemberDefinition @'
[DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr window, int index);
[DllImport("user32.dll")] public static extern int SetWindowLong(IntPtr window, int index, int value);
'@

[xml]$xaml = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
  Title="ClimbLoop overlay" WindowStyle="None" AllowsTransparency="True" Background="Transparent" Topmost="True" ShowInTaskbar="False"
  ShowActivated="False" Focusable="False" IsHitTestVisible="False" ResizeMode="NoResize" SizeToContent="WidthAndHeight"
  FontFamily="Segoe UI" FontSize="14" Foreground="#EEF6F4" Left="-4000" Top="0">
  <Border x:Name="Panel" Background="#D6090E11" BorderBrush="#47A5B7B3" BorderThickness="1" CornerRadius="10" Padding="13,11">
    <StackPanel>
      <DockPanel>
        <TextBlock x:Name="Rate" DockPanel.Dock="Right" Foreground="#B9C9C5" VerticalAlignment="Bottom" Margin="0,0,0,2"/>
        <TextBlock x:Name="Cs" FontSize="24" FontWeight="Bold" Foreground="White"/>
        <TextBlock Text="CS" Foreground="#B9C9C5" VerticalAlignment="Bottom" Margin="6,0,0,2"/>
      </DockPanel>
      <StackPanel x:Name="Path" Orientation="Horizontal" Margin="0,8,0,8"/>
      <DockPanel>
        <TextBlock x:Name="Gap" DockPanel.Dock="Right" FontSize="15" FontWeight="SemiBold" Margin="10,0,0,0"/>
        <TextBlock x:Name="Heading" FontSize="15" FontWeight="SemiBold" TextTrimming="CharacterEllipsis"/>
      </DockPanel>
      <Grid x:Name="Bar" Height="5" Margin="0,7,0,0" Background="#29FFFFFF">
        <Grid.ColumnDefinitions><ColumnDefinition/><ColumnDefinition/><ColumnDefinition/></Grid.ColumnDefinitions>
        <Border Background="#85EBBB"/><Border Grid.Column="1" Background="#F1CE89"/>
      </Grid>
      <StackPanel x:Name="Parts" Margin="0,5,0,0"/>
      <TextBlock x:Name="Notice" FontSize="10.5" Foreground="#B9C9C5" TextWrapping="Wrap" Margin="0,10,0,0"/>
    </StackPanel>
  </Border>
</Window>
'@
$window = [Windows.Markup.XamlReader]::Load((New-Object Xml.XmlNodeReader $xaml))
$ui = @{}
foreach ($name in 'Panel', 'Rate', 'Cs', 'Path', 'Gap', 'Heading', 'Bar', 'Parts', 'Notice') { $ui[$name] = $window.FindName($name) }
$colors = @{ short = '#F1CE89'; enough = '#85EBBB'; owned = '#A5B7B3' }
$brush = New-Object Windows.Media.BrushConverter
$images = @{}

function Get-Picture([string]$file, [int]$size) {
  if (-not $images.ContainsKey($file)) {
    $bitmap = New-Object Windows.Media.Imaging.BitmapImage
    $bitmap.BeginInit(); $bitmap.CacheOption = 'OnLoad'; $bitmap.UriSource = [Uri]$file; $bitmap.EndInit(); $bitmap.Freeze()
    $images[$file] = $bitmap
  }
  $image = New-Object Windows.Controls.Image
  $image.Source = $images[$file]; $image.Width = $size; $image.Height = $size
  $image
}

function New-Text([string]$text, [string]$color) {
  $block = New-Object Windows.Controls.TextBlock
  $block.Text = $text; $block.Foreground = $brush.ConvertFromString($color); $block.VerticalAlignment = 'Center'
  $block
}

function Show-Scene($scene) {
  $ui.Panel.Width = if ($scene.compact) { 264 } else { 272 }
  $ui.Cs.Text = $scene.cs; $ui.Rate.Text = $scene.rate
  $ui.Heading.Text = $scene.title; $ui.Gap.Text = $scene.gap; $ui.Gap.Foreground = $brush.ConvertFromString($colors[$scene.tone])

  $ui.Notice.Text = $scene.notice; $ui.Notice.Visibility = if ($scene.notice) { 'Visible' } else { 'Collapsed' }

  $ui.Path.Children.Clear()
  $ui.Path.Visibility = if ($scene.compact) { 'Collapsed' } else { 'Visible' }
  foreach ($step in $scene.path) {
    $frame = New-Object Windows.Controls.Border
    $frame.BorderThickness = 2; $frame.CornerRadius = 4; $frame.Margin = '0,0,8,0'
    $frame.BorderBrush = $brush.ConvertFromString($(switch ($step.state) { 'done' { '#85EBBB' } 'next' { '#F1CE89' } default { '#00000000' } }))
    $frame.Opacity = if ($step.state -eq 'later') { 0.6 } else { 1 }
    $frame.Child = Get-Picture $step.icon 34
    [void]$ui.Path.Children.Add($frame)
  }

  $ui.Bar.Visibility = if ($scene.bar) { 'Visible' } else { 'Collapsed' }
  if ($scene.bar) {
    $shares = $scene.bar.spent, $scene.bar.held, [Math]::Max(0.0, 1 - $scene.bar.spent - $scene.bar.held)
    for ($i = 0; $i -lt 3; $i++) { $ui.Bar.ColumnDefinitions[$i].Width = New-Object Windows.GridLength ([double]$shares[$i]), 'Star' }
  }

  $ui.Parts.Children.Clear()
  foreach ($part in $scene.parts) {
    $row = New-Object Windows.Controls.DockPanel
    $row.Margin = if ($part.nested) { '32,5,0,0' } else { '0,5,0,0' }
    $gap = New-Text $part.gap $colors[$part.tone]
    [Windows.Controls.DockPanel]::SetDock($gap, 'Right')
    $picture = Get-Picture $part.icon $(if ($part.nested) { 20 } else { 24 })
    $picture.Margin = '0,0,8,0'
    $label = New-Text $part.name $(if ($part.tone -eq 'owned') { $colors.owned } else { '#EEF6F4' })
    $label.TextTrimming = 'CharacterEllipsis'
    foreach ($child in $gap, $picture, $label) { [void]$row.Children.Add($child) }
    [void]$ui.Parts.Children.Add($row)
  }
}

# League scales its own display with the height of the screen, so the overlay does too.
$scale = [Windows.SystemParameters]::PrimaryScreenHeight / 1080
$ui.Panel.LayoutTransform = New-Object Windows.Media.ScaleTransform $scale, $scale
$window.Add_SizeChanged({
  $window.Left = [Windows.SystemParameters]::PrimaryScreenWidth - $window.ActualWidth - 12 * $scale
  $window.Top = 56 * $scale
})
$window.Add_SourceInitialized({
  # Transparent to the mouse, never active, and absent from Alt+Tab.
  $handle = (New-Object Windows.Interop.WindowInteropHelper $window).Handle
  $style = [ClimbLoop.Window]::GetWindowLong($handle, -20)
  [void][ClimbLoop.Window]::SetWindowLong($handle, -20, $style -bor 0x20 -bor 0x80 -bor 0x08000000)
})

$client = New-Object IO.Pipes.NamedPipeClientStream '.', $Pipe, 'In', 'Asynchronous'
$client.Connect(10000)
$reader = New-Object IO.StreamReader $client, ([Text.Encoding]::UTF8)
$script:line = $reader.ReadLineAsync()
$timer = New-Object Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(50)
$timer.Add_Tick({
  try {
    $latest = $null
    while ($script:line.IsCompleted) {
      if ($script:line.IsFaulted -or $null -eq $script:line.Result) { $timer.Stop(); $window.Close(); return }
      $latest = $script:line.Result
      $script:line = $reader.ReadLineAsync()
    }
    if ($latest) { Show-Scene ($latest | ConvertFrom-Json) }
  } catch {
    # A drawing error would otherwise be lost and leave an old number on screen.
    [Console]::Error.WriteLine($_); $script:failed = $true; $timer.Stop(); $window.Close()
  }
})
$timer.Start()
[void]$window.ShowDialog()
$reader.Dispose()
if ($script:failed) { exit 1 }
