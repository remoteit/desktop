import { post } from './post'
import { graphQLBasicRequest, graphQLGetErrors } from './graphQL'
import { sharedRead } from './accountCaches'

/* Lent reach (graphql-api docs/PROXY-GROUPS.md §15, "Lent reach"): on a machine you are signed in on, something that is
   not you — a system service (Time Machine's backupd), another account on it, or something no program owns (file
   sharing, a VM or a container) — was blocked from reaching a device through its subnet. It may use your remote.it access
   only if you allow it: Allow with your sign-in there, never ask again, or not now. And you may share all your access
   with the machine. Each answer is for your own sign-in there and ends with it.

   graphql's Device.lentBlocked and Device.lentChoices, read with your own token; null unless you are signed in on the
   device. Offered only where the API has them, read from its schema once (as services/deviceSignIns). */

export type LentEntry = {
  key: string
  sourceKind: 'system' | 'account' | 'none'
  account: string | null
  accountName: string | null
  appName: string | null
  product: string | null
  targetDevice: string
  targetName: string | null
  targetHost: string
  port: number
  protocol: string
  lastAt: string | null
  count: number | null
}

export type LentReach = { blocked: LentEntry[]; grants: LentEntry[]; nevers: LentEntry[]; sharing: boolean }

const ENTRY = 'key sourceKind account accountName appName product targetDevice targetName targetHost port protocol lastAt count'

let schema: Promise<boolean> | undefined

function served(): Promise<boolean> {
  if (!schema)
    schema = post({ query: 'query LentFields { device: __type(name: "Device") { fields { name } } }' }).then(response => {
      if (response === 'ERROR' || !response.data?.data?.device) {
        schema = undefined
        return false
      }
      const names = new Set((response.data.data.device.fields || []).map((field: { name: string }) => field.name))
      return names.has('lentBlocked') && names.has('lentChoices')
    })
  return schema
}

const reading = sharedRead(readLent)
// What was blocked on a device for you to decide, and your answers there; null where the API has none, you are not
// signed in on it, or it failed.
export const graphQLDeviceLentReach = (deviceId: string): Promise<LentReach | null> => reading(deviceId)

async function readLent(deviceId: string): Promise<LentReach | null> {
  if (!(await served())) return null
  const query = `query DeviceLentReach($id: [String!]!) {
    login { device(id: $id) { id lentBlocked { ${ENTRY} } lentChoices { grants { ${ENTRY} } nevers { ${ENTRY} } sharing } } }
  }`
  const variables = { id: [deviceId] }
  const response = await post({ query, variables })
  if (response === 'ERROR') return null
  if (graphQLGetErrors(response, true, { query, variables })) return null
  const device = response.data?.data?.login?.device?.[0]
  if (!device?.lentBlocked || !device?.lentChoices) return null
  return { blocked: device.lentBlocked, ...device.lentChoices }
}

export type LentAnswer = 'allowLent' | 'neverLent' | 'snoozeLent' | 'removeLent'

// Your answer to something blocked on a device (or the removal of one), for your sign-in there. True when taken.
export async function answerLent(deviceId: string, key: string, answer: LentAnswer): Promise<boolean> {
  const result = await graphQLBasicRequest(
    `mutation AnswerLent($deviceId: String!, $key: String!) { ${answer}(deviceId: $deviceId, key: $key) }`,
    { deviceId, key }
  )
  reading.forget()
  return result !== 'ERROR'
}

// Share all your access with the machine while you are signed in there, or stop.
export async function shareWithMachine(deviceId: string, on: boolean): Promise<boolean> {
  const result = await graphQLBasicRequest(
    `mutation ShareWithMachine($deviceId: String!, $on: Boolean!) { shareWithMachine(deviceId: $deviceId, on: $on) }`,
    { deviceId, on }
  )
  reading.forget()
  return result !== 'ERROR'
}

// Who asked, as a person reads it: the program and what it belongs to, and whose it is.
export function lentSource(entry: LentEntry): { app: string | null; who: 'system' | 'account' | 'none'; account: string | null } {
  const app = entry.appName ? (entry.product ? `${entry.appName} (${entry.product})` : entry.appName) : null
  return { app, who: entry.sourceKind, account: entry.accountName || entry.account }
}

// For tests, and for a change of API or sign-in.
export function resetDeviceLentReach() {
  schema = undefined
  reading.forget()
}
