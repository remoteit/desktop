export type ConnectRouteKind = 'address' | 'webAddress' | 'webUnchecked' | 'terminal' | 'localPort' | 'public'

export type ConnectSituation = {
  address: boolean // this machine reaches the service by its address (Access on, services/localSubnet)
  terminal: boolean // an ssh service this browser can open as a terminal (helpers/terminalHelper)
  localPort: boolean // a local port is offered on this machine (services/localPorts)
  localPortChosen?: boolean // the person opened or asked for the local port
  publicDisabled?: boolean
  backendConnection?: boolean // the legacy 'public' slot renders private desktop controls instead
  publicActive?: boolean // the connection in that slot is on
  // A web service opened at its web address (services/webAddress): 'unchecked' where that could not be checked, 'pending'
  // until it is known. A public address is never what either falls back to.
  web?: 'address' | 'unchecked' | 'pending'
}

export type ConnectRoutes = { primary: ConnectRouteKind | 'checking'; others: ConnectRouteKind[] }

/** The ways to connect, best first: by address, at a web service's web address, a terminal, on a local port, then
 *  through a public address. A route the person already turned on leads, so its controls stay in front of them. */
export function chooseRoutes(situation: ConnectSituation): ConnectRoutes {
  const { address, terminal, localPort, localPortChosen, publicActive, web } = situation
  const order: ConnectRouteKind[] = []
  if (address) order.push('address')
  if (!situation.publicDisabled && web === 'address') order.push('webAddress')
  if (!situation.publicDisabled && web === 'unchecked') order.push('webUnchecked')
  if (terminal) order.push('terminal')
  if (localPort) order.push('localPort')
  const showConnection = situation.publicDisabled ? situation.backendConnection : !web || publicActive
  if (showConnection) order.push('public')

  const lead: ConnectRouteKind | undefined = publicActive && showConnection
    ? 'public'
    : localPortChosen && localPort
    ? 'localPort'
    : undefined
  const ordered = lead ? [lead, ...order.filter(kind => kind !== lead)] : order
  if (!ordered.length) return { primary: 'checking', others: [] }
  return { primary: ordered[0], others: ordered.slice(1) }
}
