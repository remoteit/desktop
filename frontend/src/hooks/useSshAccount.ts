import { useEffect, useState } from 'react'
import { graphQLBasicRequest } from '../services/graphQL'

/* The person's own ssh account on a service's device (graphql sshAccount), for the service of an app that signs people
   in by certificate: what its ssh command logs in as, so the command works as it is copied. The account differs from
   device to device — each keeps the name it was first given —, so it is asked for the service, never made up from the
   person's email. Undefined until answered, and where they have none or it cannot be read: the command then names no
   login, as before. */
export function useSshAccount(serviceId?: string, byCertificate?: boolean): string | undefined {
  const [account, setAccount] = useState<string>()
  useEffect(() => {
    setAccount(undefined)
    if (!serviceId || !byCertificate) return
    let live = true
    graphQLBasicRequest(
      'query SshAccount($serviceId: String!) { sshAccount(serviceId: $serviceId) }',
      { serviceId },
      true
    ).then(result => {
      if (live && result !== 'ERROR') setAccount(result?.data?.data?.sshAccount || undefined)
    })
    return () => {
      live = false
    }
  }, [serviceId, byCertificate])
  return account
}
