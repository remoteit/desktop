import type { DeviceApp, DeviceAppService } from '../services/graphQLDeviceApps'

/* Plain ssh to a remote.it name: a machine signed in on its remote.it device app gets a certificate for its own ssh
   (connectd remoteit-device ssh-config), which an app that signs people in by certificate takes — so its command works
   there as it is. */

/** An app's service that opens as a terminal (pages/TerminalPage) with the person's own account and a certificate: the
 *  service is ssh and its app declares person-certificates (presence-contract docs/self-contained-apps.md,
 *  "Capabilities, as the platform keeps them"). graphql's sshAccount, sshCertificate and sshHostKey answer for its ssh
 *  service. */
export const opensTerminal = (
  app?: Pick<DeviceApp, 'capabilities'>,
  service?: Pick<DeviceAppService, 'protocol'> | null
) => service?.protocol === 'ssh' && !!app?.capabilities?.includes('person-certificates')

/** The ssh command for a name and port: the port named only when it is not 22, and the login when one is given — the
 *  person's own account there (hooks/useSshAccount), which ssh then logs in as whatever its configuration says. */
export const sshCommand = (name: string, port?: number, login?: string) => {
  const host = login ? `${login}@${name}` : name
  return port && port !== 22 ? `ssh -p ${port} ${host}` : `ssh ${host}`
}
