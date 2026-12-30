import path from 'path'
import Logger from './Logger'
import cli from './cliInterface'
import EventBus from './EventBus'
import Command from './Command'
import environment from './environment'

export default async function launch(command: string, type: 'TERMINAL' | 'SCRIPT' | 'COMMAND' = 'COMMAND') {
  Logger.info('LAUNCH', { type, path: __filename })
  let scriptPath = ''

  if (type === 'TERMINAL') {
    if (environment.isMac) {
      command = `osascript -e 'tell application "Terminal" to do script "${command
        .replace(/"/g, '\\"')
        .replace(/\\/g, '\\')}" activate'`
    } else if (environment.isLinux) {
      command = `gnome-terminal -- /bin/bash -c '${command}; read'`
    } else {
      // When the 32-bit (ia32) build runs on 64-bit Windows, WOW64 redirects
      // C:\Windows\System32 to SysWOW64 — which lacks OpenSSH and other native
      // tools. Spawning cmd.exe via the Sysnative alias gives us the host's
      // native cmd, so PATH lookup resolves the real System32 binaries.
      const cmd =
        process.env.PROCESSOR_ARCHITEW6432 && process.env.SystemRoot
          ? `"${process.env.SystemRoot}\\Sysnative\\cmd.exe"`
          : 'cmd'
      command = `start "" ${cmd} /k ${command.replace('start cmd /k', '')}`
    }
  }

  if (type === 'SCRIPT') {
    const [script, ...rest] = command.split(' ')
    scriptPath = environment.isDev
      ? path.resolve(__dirname, '../scripts/', script)
      : path.resolve(environment.binPath, script)
    command = rest.join(' ')
    if (environment.isWindows) {
      command = `powershell -ExecutionPolicy Bypass -NoProfile -File "${scriptPath}" ${command}`
    } else {
      command = `${scriptPath} ${command}`
    }
    // The arguments come from the connection's launch template: a user, a host, a password.
    Logger.info('SCRIPT', { script, scriptPath })
  }

  // Not reported to Airbrake: this shells out to the user's own terminal, VNC
  // or RDP client, so a failure here almost always means the app isn't
  // installed or the OS denied us -- their environment, not our defect.
  const commands = new Command({ command, report: false })
  commands.onError = (e: Error) => {
    Logger.error('LAUNCH APP ERROR', e)
    let message = e.toString()
    if (message.includes('[CATransaction synchronize]')) return
    if (type === 'SCRIPT')
      message = `SCRIPT FAILED. Please check anti-virus software and file permissions for "${scriptPath}".`
    EventBus.emit(cli.EVENTS.error, message)
  }

  const result = await commands.exec()

  if (result && result.includes('Command failed:')) {
    EventBus.emit(cli.EVENTS.error, result.toString())
    Logger.warn('LAUNCH APP COMMAND FAILURE')
  }

  Logger.info('LAUNCH RESULT', { result })
}
