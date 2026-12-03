<#
  Mantém o servidor do Segmenta Studio no ar neste PC com Windows.

  Rode UMA vez, no PowerShell como Administrador:
    powershell -ExecutionPolicy Bypass -File .\manter-no-ar.ps1

  O que faz (e como desfazer):
   1. Energia na tomada: nunca suspender nem hibernar. A tela pode apagar normalmente.
      Desfazer: Configurações > Sistema > Energia.
   2. WSL: não desligar a máquina virtual por ociosidade (.wslconfig, vmIdleTimeout=-1).
   3. Tarefa agendada "Segmenta - servidor": ao ligar o PC, mesmo sem ninguém entrar na
      conta, sobe o Ubuntu (e com ele o Docker e o Supabase). Pede a senha da sua conta do
      Windows, porque o WSL é por usuário. Se a senha mudar, rode este script de novo.
      Desfazer: Unregister-ScheduledTask -TaskName "Segmenta - servidor"
   4. Só com -IpProxyTI <ip>: quando a TI publicar o servidor, libera a porta 8080 deste PC
      SÓ para o proxy da TI (encaminhamento para o WSL + regra no firewall do Windows).
      Desfazer: netsh interface portproxy delete v4tov4 listenport=8080 listenaddress=0.0.0.0
                Remove-NetFirewallRule -DisplayName "Segmenta - portaria (proxy da TI)"
#>
#Requires -RunAsAdministrator
param([string]$Distro = 'Ubuntu-24.04', [string]$IpProxyTI = '')
$ErrorActionPreference = 'Stop'

Write-Host '==> Energia: sem suspensão nem hibernação na tomada'
powercfg /change standby-timeout-ac 0
powercfg /change hibernate-timeout-ac 0

Write-Host '==> WSL: sem desligamento por ociosidade'
$cfg = Join-Path $env:USERPROFILE '.wslconfig'
$texto = if (Test-Path $cfg) { Get-Content $cfg -Raw } else { '' }
if ($texto -notmatch '(?m)^\s*vmIdleTimeout\s*=') {
  if ($texto -notmatch '(?m)^\s*\[wsl2\]') { $texto = $texto.TrimEnd() + "`r`n[wsl2]`r`n" }
  $texto = $texto -replace '(?m)^(\s*\[wsl2\]\s*)$', "`$1`r`nvmIdleTimeout=-1"
  Set-Content -Path $cfg -Value $texto.Trim() -Encoding ascii
}

Write-Host "==> Tarefa agendada: subir o $Distro ao ligar o PC"
$cred = Get-Credential -UserName "$env:USERDOMAIN\$env:USERNAME" -Message 'Senha da sua conta do Windows (para a tarefa rodar sem ninguém logado)'
$acao = New-ScheduledTaskAction -Execute 'wsl.exe' -Argument "-d $Distro --exec /bin/sleep infinity"
$gatilho = New-ScheduledTaskTrigger -AtStartup
$gatilho.Delay = 'PT1M'
$ajustes = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable
Register-ScheduledTask -TaskName 'Segmenta - servidor' -Action $acao -Trigger $gatilho -Settings $ajustes `
  -User $cred.UserName -Password $cred.GetNetworkCredential().Password -RunLevel Limited -Force | Out-Null
Start-ScheduledTask -TaskName 'Segmenta - servidor'

if ($IpProxyTI) {
  Write-Host "==> Porta 8080 liberada só para o proxy da TI ($IpProxyTI)"
  netsh interface portproxy delete v4tov4 listenport=8080 listenaddress=0.0.0.0 2>$null | Out-Null
  netsh interface portproxy add v4tov4 listenport=8080 listenaddress=0.0.0.0 connectport=8080 connectaddress=127.0.0.1 | Out-Null
  Get-NetFirewallRule -DisplayName 'Segmenta - portaria (proxy da TI)' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  New-NetFirewallRule -DisplayName 'Segmenta - portaria (proxy da TI)' -Direction Inbound -Protocol TCP `
    -LocalPort 8080 -RemoteAddress $IpProxyTI -Action Allow | Out-Null
}

Write-Host ''
Write-Host 'Pronto. Depois de reiniciar o PC, em ~2 minutos o servidor volta sozinho.' -ForegroundColor Green
Write-Host 'Para conferir: wsl -d' $Distro '-u root -- docker ps'
