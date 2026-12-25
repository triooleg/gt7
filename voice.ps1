$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Speech
$voice=New-Object System.Speech.Synthesis.SpeechSynthesizer
$name=$voice.GetInstalledVoices().VoiceInfo | Where-Object {$_.Culture.Name -eq 'ru-RU'} | Select-Object -First 1 -ExpandProperty Name
if (!$name) {throw 'ru-RU voice missing'}
$voice.SelectVoice($name)
$voice.Rate=2
while ($null -ne ($line=[Console]::ReadLine())) {
  if ($line -eq 'stop') {$voice.SpeakAsyncCancelAll(); continue}
  $text=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($line.Substring(1)))
  if ($line.StartsWith('!')) {
    $voice.SpeakAsyncCancelAll()
    $voice.SetOutputToDefaultAudioDevice()
    [void]$voice.SpeakAsync($text)
  } else {
    $buffer=New-Object IO.MemoryStream
    $voice.SetOutputToWaveStream($buffer)
    $voice.Speak($text)
    $voice.SetOutputToNull()
    [Console]::WriteLine([Convert]::ToBase64String($buffer.ToArray()))
    $buffer.Dispose()
  }
}
$voice.Dispose()
