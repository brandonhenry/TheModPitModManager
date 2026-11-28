param([Parameter(Mandatory)][string]$AppPath)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

function Named-Control([string]$Name) {
  [System.Windows.Automation.PropertyCondition]::new(
    [System.Windows.Automation.AutomationElement]::NameProperty, $Name
  )
}

function Wait-ForControl([string]$Name, [switch]$Hyperlink) {
  $deadline = [DateTime]::UtcNow.AddSeconds(45)
  $scope = [System.Windows.Automation.TreeScope]::Descendants
  $condition = Named-Control $Name
  if ($Hyperlink) {
    $linkType = [System.Windows.Automation.PropertyCondition]::new(
      [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
      [System.Windows.Automation.ControlType]::Hyperlink
    )
    $condition = [System.Windows.Automation.AndCondition]::new($condition, $linkType)
  }
  $dismissControls = [System.Windows.Automation.OrCondition]::new(
    [System.Windows.Automation.Condition[]]@(
      (Named-Control "Got it!"),
      (Named-Control "No thanks"),
      (Named-Control "Skip Setup")
    )
  )
  do {
    $app.Refresh()
    if ($app.HasExited) { throw "The Mod Pit exited with code $($app.ExitCode)." }
    if ($app.MainWindowTitle -eq "The Mod Pit" -and $app.MainWindowHandle) {
      $window = [System.Windows.Automation.AutomationElement]::FromHandle($app.MainWindowHandle)
      $dismiss = $window.FindFirst($scope, $dismissControls)
      if ($dismiss) {
        $dismiss.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
      }
      $control = $window.FindFirst($scope, $condition)
      if ($control) { return $control }
    }
    Start-Sleep -Milliseconds 500
  } while ([DateTime]::UtcNow -lt $deadline)
  if ($window) {
    $window.FindAll(
      [System.Windows.Automation.TreeScope]::Descendants,
      [System.Windows.Automation.Condition]::TrueCondition
    ) | ForEach-Object { $_.Current.Name } | Where-Object { $_ } |
      Select-Object -First 50 | Write-Host
  }
  throw "The Mod Pit did not show '$Name'."
}

$app = Start-Process -FilePath $AppPath -PassThru
try {
  Wait-ForControl "Mods Store" | Out-Null
  Wait-ForControl "Team Fortress 2" -Hyperlink | Out-Null
  $dota = Wait-ForControl "Dota 2" -Hyperlink
  $dota.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
  Wait-ForControl "Workshop camera following Alchemist in third person" | Out-Null
  Write-Host "The original store lists other games and opened the live Dota 2 catalog."

  $download = Wait-ForControl "Download DOTA 3rd Person Adapter"
  $download.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
  Wait-ForControl "Added to your library." | Out-Null

  $library = Wait-ForControl "My mods" -Hyperlink
  $library.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
  Wait-ForControl "Import archive" | Out-Null
  Wait-ForControl "Active profile" | Out-Null
  Wait-ForControl "DOTA 3rd Person Adapter" | Out-Null
  Write-Host "Dota 2 keeps its library and profile controls in the shared workspace."

  $link = "themodpit://install?game=deadlock&listing=gray-fullbuster-as-kelvin-74d97079&release=v1.0.0&artifact=power-of-ice-gray"
  Start-Process $link
  Wait-ForControl "Power of Ice Gray" | Out-Null
  Wait-ForControl "Share Profile" | Out-Null
  Write-Host "The registered Windows install link selected the requested Gray edition."
} finally {
  if (!$app.HasExited) { Stop-Process -Id $app.Id }
}
