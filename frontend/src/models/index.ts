import { Models } from '@rematch/core'
import accounts from './accounts'
import { adminDevices } from './adminDevices'
import agents from './agents'
import { adminPartners } from './adminPartners'
import { adminUsers } from './adminUsers'
import { adminEnterpriseLicenses } from './adminEnterpriseLicenses'
import { adminAddonLicenses } from './adminAddonLicenses'
import adminNotices from './adminNotices'
import announcements from './announcements'
import applicationTypes from './applicationTypes'
import auth from './auth'
import backend from './backend'
import billing from './billing'
import binaries from './binaries'
import bluetooth from './bluetooth'
import chat from './chat'
import chatLive from './chatLive'
import connections from './connections'
import contacts from './contacts'
import devices from './devices'
import feedback from './feedback'
import files from './files'
import jobs from './jobs'
import keys from './keys'
import labels from './labels'
import lists from './lists'
import logs from './logs'
import networks from './networks'
import organization from './organization'
import partnerStats from './partnerStats'
import plans from './plans'
import products from './products'
import search from './search'
import sessions from './sessions'
import shares from './shares'
import tags from './tags'
import ui from './ui'
import user from './user'

export interface RootModel extends Models<RootModel> {
  accounts: typeof accounts
  adminDevices: typeof adminDevices
  agents: typeof agents
  adminPartners: typeof adminPartners
  adminUsers: typeof adminUsers
  adminEnterpriseLicenses: typeof adminEnterpriseLicenses
  adminAddonLicenses: typeof adminAddonLicenses
  adminNotices: typeof adminNotices
  announcements: typeof announcements
  applicationTypes: typeof applicationTypes
  auth: typeof auth
  backend: typeof backend
  billing: typeof billing
  binaries: typeof binaries
  bluetooth: typeof bluetooth
  chat: typeof chat
  chatLive: typeof chatLive
  connections: typeof connections
  contacts: typeof contacts
  devices: typeof devices
  feedback: typeof feedback
  files: typeof files
  jobs: typeof jobs
  keys: typeof keys
  labels: typeof labels
  lists: typeof lists
  logs: typeof logs
  networks: typeof networks
  organization: typeof organization
  partnerStats: typeof partnerStats
  plans: typeof plans
  products: typeof products
  search: typeof search
  sessions: typeof sessions
  shares: typeof shares
  tags: typeof tags
  ui: typeof ui
  user: typeof user
}

export const models: RootModel = {
  accounts,
  adminDevices,
  agents,
  adminPartners,
  adminUsers,
  adminEnterpriseLicenses,
  adminAddonLicenses,
  adminNotices,
  announcements,
  applicationTypes,
  auth,
  backend,
  billing,
  binaries,
  bluetooth,
  chat,
  chatLive,
  connections,
  contacts,
  devices,
  feedback,
  files,
  jobs,
  keys,
  labels,
  lists,
  logs,
  networks,
  organization,
  partnerStats,
  plans,
  products,
  search,
  sessions,
  shares,
  tags,
  ui,
  user,
}
