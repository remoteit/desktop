import { IP_PRIVATE } from '@common/constants'
import { Box, Chip, ListItemText, Typography } from '@mui/material'
import React from 'react'
import i18n from '../i18n'
import { RestoreButton } from '../buttons/RestoreButton'
import { lanShareRestriction, lanShared } from '../helpers/lanSharing'
import { toLookup } from '../helpers/utilHelper'
import { PERMISSION } from '../models/organization'
import { Avatar } from './Avatar'
import { AvatarList } from './AvatarList'
import { ConnectAttribute } from './ConnectAttribute'
import { DeviceGeo } from './DeviceGeo'
import { DeviceGraphColumn } from './DeviceGraphColumn'
import { DeviceName } from './DeviceName'
import { DeviceRole } from './DeviceRole'
import { Duration } from './Duration'
import { Icon } from './Icon'
import { INITIATOR_PLATFORMS } from './InitiatorPlatform'
import { LicenseChip } from './LicenseChip'
import { Link } from './Link'
import { QualityDetails } from './QualityDetails'
import { ReactiveTags } from './ReactiveTags'
import { ServiceGraphColumn } from './ServiceGraphColumn'
import { ServiceIndicators } from './ServiceIndicators'
import { ServiceMiniState } from './ServiceMiniState'
import { StatusChip } from './StatusChip'
import { TargetPlatform } from './TargetPlatform'
import { TimeSeries } from './TimeSeries'
import { Timestamp } from './Timestamp'
import { SubnetName } from './SubnetName'
import { AgentStatus } from './AgentStatus'
import { HostedByLine, gatewayName } from './HostedBy'
import { formatPorts, isMultiPort } from '../services/multiPortServices'

export class Attribute<TOptions = IDataOptions> {
  id: string = ''
  private _label: string | React.ReactNode = ''
  private _help?: string
  required: boolean = false
  align?: 'left' | 'right' | 'center'
  defaultWidth: number = 150
  type: 'MASTER' | 'SERVICE' | 'DEVICE' | 'INSTANCE' | 'CONNECTION' | 'RESTORE' | 'CUSTOMER' | 'SCRIPT' = 'MASTER'
  feature?: string // key to plan limit name - used for tagging visibility
  multiline?: boolean
  copyable?: boolean // show copy icon on DataDisplay
  details: boolean = true // show on device details page
  column: boolean = true // show as device list column
  translate: boolean = true // resolve label/help via the columns.<id> catalog; false for internal-only registries (e.g. admin)
  labelKey?: string // override catalog key for the label - for registries that key outside columns.<id>
  query?: string // key to device query - fall back to id
  value: (options: TOptions) => React.ReactNode = options => options as React.ReactNode
  width = (columnWidths: ILookup<number>) => columnWidths[this.id] || this.defaultWidth

  // Column/attribute labels are defined once at module load, so they resolve
  // their translation at access (render) time, keyed by the attribute id under
  // the `columns.<id>` namespace. Non-string labels (React nodes) pass through
  // unchanged; a missing translation falls back to the original English label.
  get label(): string | React.ReactNode {
    // Non-string labels (React nodes) and intentionally-blank labels (e.g. an
    // actions column) pass through untranslated — translating an empty default
    // with returnEmptyString:false would otherwise leak the raw `columns.<id>` key.
    // Internal-only registries (translate: false, e.g. admin) also pass through so
    // their generic ids (created, license, …) don't collide with device columns.
    if (!this.translate || typeof this._label !== 'string' || this._label === '') return this._label
    return i18n.t(this.labelKey || `columns.${this.id}`, { defaultValue: this._label })
  }
  set label(value: string | React.ReactNode) {
    this._label = value
  }

  get help(): string | undefined {
    return this._help && this.translate ? i18n.t(`columns.${this.id}_help`, { defaultValue: this._help }) : this._help
  }
  set help(value: string | undefined) {
    this._help = value
  }

  constructor(options: {
    id: Attribute<TOptions>['id']
    label: Attribute<TOptions>['label']
    help?: Attribute<TOptions>['help']
    required?: Attribute<TOptions>['required']
    align?: Attribute<TOptions>['align']
    column?: Attribute<TOptions>['column']
    defaultWidth?: Attribute<TOptions>['defaultWidth']
    feature?: Attribute<TOptions>['feature']
    multiline?: Attribute<TOptions>['multiline']
    copyable?: Attribute<TOptions>['copyable']
    details?: Attribute<TOptions>['details']
    query?: Attribute<TOptions>['query']
    labelKey?: Attribute<TOptions>['labelKey']
    type?: Attribute<TOptions>['type']
    value?: Attribute<TOptions>['value']
  }) {
    Object.assign(this, options)
  }

  show(feature?: ILookup<boolean>) {
    return !this.feature || !feature ? true : feature[this.feature]
  }
}

export class DeviceAttribute<TOptions = IDataOptions> extends Attribute<TOptions> {
  type: Attribute<TOptions>['type'] = 'DEVICE'
}

class InstanceAttribute<TOptions = IDataOptions> extends Attribute<TOptions> {
  type: Attribute<TOptions>['type'] = 'INSTANCE'
}

class ServiceAttribute<TOptions = IDataOptions> extends Attribute<TOptions> {
  type: Attribute<TOptions>['type'] = 'SERVICE'
}

class ConnectionAttribute<TOptions = IDataOptions> extends Attribute<TOptions> {
  type: Attribute<TOptions>['type'] = 'CONNECTION'
}

class RestoreAttribute<TOptions = IDataOptions> extends Attribute<TOptions> {
  type: Attribute<TOptions>['type'] = 'RESTORE'
}

// The API withholds a service's host from anyone who can't manage it,
// so show them neither host nor port rather than a false 127.0.0.1.
const managed = (device?: IDevice) => !!device?.permissions.includes('MANAGE')

const ATTRIBUTES = [
  { label: 'Category A', id: 'categoryA' },
  { label: 'Category B', id: 'categoryB' },
  { label: 'Category C', id: 'categoryC' },
  { label: 'Category D', id: 'categoryD' },
  { label: 'Category E', id: 'categoryE' },
  { label: 'Status A', id: 'statusA' },
  { label: 'Status B', id: 'statusB' },
  { label: 'Status C', id: 'statusC' },
  { label: 'Status D', id: 'statusD' },
  { label: 'Status E', id: 'statusE' },
]

export const attributes: Attribute[] = [
  new RestoreAttribute({
    id: 'restore',
    label: 'Restore',
    value: ({ device }) => device && <RestoreButton device={device} />,
    required: true,
  }),
  new Attribute({
    id: 'deviceName',
    label: 'Name',
    defaultWidth: 400,
    required: true,
    details: false,
    value: ({ device, connection, connections, mobile }) => {
      const line = device?.thisDevice ? (
        i18n.t('attributeValue.thisSystem', { defaultValue: 'This system' })
      ) : device?.virtual ? (
        <HostedByLine device={device} inline />
      ) : undefined
      return (
        <ListItemText
          primary={<DeviceName device={device} connection={connection} />}
          secondary={
            mobile ? (
              <Box component="span" sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
                <StatusChip device={device} connections={connections} />
                {line && (
                  <Box component="span" sx={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {line}
                  </Box>
                )}
              </Box>
            ) : (
              line
            )
          }
          primaryTypographyProps={mobile ? { sx: { opacity: device?.state === 'active' ? 1 : 0.4 } } : undefined}
          secondaryTypographyProps={mobile ? { component: 'div' } : undefined}
          sx={{ marginRight: 1, opacity: mobile || device?.state === 'active' ? 1 : 0.4 }}
        />
      )
    },
  }),
  new ServiceAttribute({
    id: 'serviceStatus',
    label: 'Status',
    defaultWidth: 100,
    details: false,
    value: ({ service, connection }) => (
      <StatusChip service={service} connections={connection ? [connection] : undefined} />
    ),
  }),
  new ServiceAttribute({
    id: 'serviceAction',
    label: 'Action',
    details: false,
    defaultWidth: 160,
    value: ({ device, service, connection }) => <ConnectAttribute {...{ device, service, connection }} />,
  }),
  new ServiceAttribute({
    id: 'serviceName',
    query: 'serviceView',
    label: 'Service Name',
    defaultWidth: 300,
    required: true,
    details: false,
    value: ({ service, connection }) => (
      <ListItemText
        primary={<DeviceName service={service} connection={connection} />}
        sx={{ marginRight: 1, opacity: service?.state === 'active' ? 1 : 0.4 }}
      />
    ),
  }),
  new ServiceAttribute({
    id: 'serviceState',
    query: 'serviceId',
    label: 'Type',
    defaultWidth: 110,
    details: false,
    value: ({ service, connection }) => <ServiceMiniState service={service} connection={connection} />,
  }),
  new DeviceAttribute({
    id: 'status',
    label: 'Status',
    query: 'deviceName',
    defaultWidth: 100,
    value: ({ device, connections }) => <StatusChip device={device} connections={connections} />,
  }),
  new DeviceAttribute({
    id: 'deviceTimeSeries',
    query: 'deviceTimeSeries',
    label: <DeviceGraphColumn />,
    details: false,
    value: ({ device }) => (
      <Link
        to={`/devices/${device?.id}/details`}
        onClick={event => event.stopPropagation()}
        sx={{ position: 'relative', zIndex: 3, paddingTop: 1 }}
      >
        <TimeSeries timeSeries={device?.timeSeries} online={device?.state === 'active'} />
      </Link>
    ),
  }),
  new ServiceAttribute({
    id: 'serviceTimeSeries',
    details: false,
    label: <ServiceGraphColumn />,
    value: ({ device, service }) => (
      <Link
        to={`/devices/${device?.id}/${service?.id}/connect`}
        onClick={event => event.stopPropagation()}
        sx={{ position: 'relative', zIndex: 3, paddingTop: 1 }}
      >
        <TimeSeries timeSeries={service?.timeSeries} online={service?.state === 'active'} />
      </Link>
    ),
  }),
  new DeviceAttribute({
    id: 'tags',
    label: 'Tags',
    defaultWidth: 120,
    details: false,
    value: ({ instance }) => <ReactiveTags tags={instance?.tags || []} />,
    feature: 'tagging',
  }),
  new Attribute({
    id: 'qualitySmall',
    query: 'endpoint',
    label: 'Quality',
    defaultWidth: 120,
    value: ({ device }) => <QualityDetails device={device} small />,
  }),
  // Its name in device subnets: read on its own (services/subnetNames), never in the device list's query — `query`
  // names a field that query already has. Behind the device-sessions flag (selectAttributeFeatures).
  new DeviceAttribute({
    id: 'subnetName',
    label: 'Address',
    query: 'deviceName',
    defaultWidth: 240,
    details: false,
    feature: 'deviceSessions',
    value: ({ device }) => <SubnetName deviceId={device?.id} />,
  }),
  new ServiceAttribute({
    id: 'serviceSubnetName',
    label: 'Address',
    column: false,
    feature: 'deviceSessions',
    value: ({ service }) => <SubnetName deviceId={service?.deviceID} serviceId={service?.id} copy />,
  }),
  new DeviceAttribute({
    id: 'agent',
    label: 'Agent',
    query: 'deviceName',
    defaultWidth: 160,
    details: false,
    feature: 'deviceSessions',
    value: ({ device }) => (device?.virtual ? '–' : <AgentStatus deviceId={device?.id} />),
  }),
  new DeviceAttribute({
    id: 'subnetNameDetail',
    label: 'Address',
    query: 'deviceName',
    column: false,
    feature: 'deviceSessions',
    value: ({ device }) => <SubnetName deviceId={device?.id} copy />,
  }),
  new DeviceAttribute({
    id: 'services',
    label: 'Services',
    details: false,
    value: ({ device, connections }) => <ServiceIndicators device={device} connections={connections} />,
    defaultWidth: 300,
  }),
  new DeviceAttribute({
    id: 'deviceDescription',
    label: 'Description',
    query: 'attributes',
    multiline: true,
    details: false,
    value: ({ device }) => device?.attributes?.description,
  }),
  new DeviceAttribute({
    id: 'targetPlatform',
    label: 'Platform',
    query: 'deviceName',
    defaultWidth: 180,
    value: ({ device }) => TargetPlatform({ id: device?.targetPlatform, label: true }),
  }),
  new DeviceAttribute({
    id: 'quality',
    query: 'endpoint',
    label: 'Stability',
    value: ({ device }) => <QualityDetails device={device} />,
    column: false,
  }),
  new InstanceAttribute({
    id: 'permissions',
    label: 'Permissions',
    defaultWidth: 210,
    value: ({ instance }) => {
      return instance?.permissions.map(p => (
        <Chip label={PERMISSION[p]?.name} size="small" variant="outlined" key={p} />
      ))
    },
  }),
  new DeviceAttribute({
    id: 'role',
    query: 'owner',
    label: 'Role',
    defaultWidth: 100,
    value: ({ device }) => <DeviceRole device={device} />,
  }),
  new DeviceAttribute({
    id: 'configurable',
    label: 'Configurable',
    query: 'attributes',
    help: 'Can be remotely configured',
    value: ({ device }) =>
      device?.configurable ? (
        <>
          <Icon name="badge-check" color="success" type="solid" />
          &nbsp; {i18n.t('common.yes', { defaultValue: 'Yes' })}
        </>
      ) : (
        <>
          <Icon name="ban" color="danger" type="solid" />
          &nbsp; {i18n.t('common.no', { defaultValue: 'No' })}
        </>
      ),
  }),
  new InstanceAttribute({
    id: 'owner',
    label: 'Owner',
    defaultWidth: 210,
    value: ({ instance }) =>
      instance && (
        <Avatar email={instance.owner.email} size={22} inline>
          {instance.owner.email}
        </Avatar>
      ),
  }),
  new InstanceAttribute({
    id: 'access',
    label: 'Guests',
    defaultWidth: 200,
    value: ({ instance }) => (instance?.access.length ? <AvatarList users={instance?.access} size={22} /> : null),
  }),
  new DeviceAttribute({
    id: 'license',
    label: 'License',
    defaultWidth: 100,
    value: ({ device }) => <LicenseChip license={device?.license} />,
  }),
  new DeviceAttribute({
    id: 'lastReported',
    label: 'Last reported',
    defaultWidth: 175,
    value: ({ device }) => (
      <>
        <Timestamp date={device?.lastReported} /> &nbsp;
        {device?.state === 'active' && (
          <Typography variant="caption" component="div">
            {i18n.t('attributeValue.sinceRefresh', { defaultValue: 'since refresh' })}
          </Typography>
        )}
      </>
    ),
  }),
  new DeviceAttribute({
    id: 'created',
    label: 'Created date',
    defaultWidth: 175,
    value: ({ device }) => (device?.createdAt ? <Timestamp date={device.createdAt} /> : undefined),
  }),
  new DeviceAttribute({
    id: 'isp',
    query: 'endpoint',
    label: 'ISP',
    value: ({ device }) => device?.geo?.isp,
  }),
  new DeviceAttribute({
    id: 'connectionType',
    query: 'endpoint',
    label: 'Connection type',
    value: ({ device }) => device?.geo?.connectionType,
  }),
  new DeviceAttribute({
    // Where the device is, from its address: "Place", apart from a Location (the record devices serve).
    id: 'location',
    query: 'endpoint',
    label: 'Place',
    column: false,
    value: ({ device, session }) => {
      const geo = device?.geo || session?.geo
      return geo && <DeviceGeo geo={geo} />
    },
  }),
  new DeviceAttribute({
    id: 'city',
    label: 'City',
    details: false,
    query: 'endpoint',
    defaultWidth: 115,
    value: ({ device }) => device?.geo?.city,
  }),
  new DeviceAttribute({
    id: 'state',
    label: 'State',
    details: false,
    query: 'endpoint',
    defaultWidth: 100,
    value: ({ device }) => device?.geo?.stateName,
  }),
  new DeviceAttribute({
    id: 'country',
    label: 'Country',
    details: false,
    query: 'endpoint',
    defaultWidth: 130,
    value: ({ device }) => device?.geo?.countryName,
  }),
  new DeviceAttribute({
    id: 'externalAddress',
    label: 'External IP',
    query: 'endpoint',
    defaultWidth: 180,
    value: ({ device }) => device?.externalAddress,
  }),
  new DeviceAttribute({
    id: 'internalAddress',
    label: 'Internal IP',
    query: 'endpoint',
    value: ({ device }) => device?.internalAddress,
  }),
  new DeviceAttribute({
    id: 'id',
    label: 'Device ID',
    copyable: true,
    defaultWidth: 180,
    value: ({ device }) => device?.id,
  }),
  new DeviceAttribute({
    id: 'hardwareId',
    label: 'Hardware ID',
    copyable: true,
    defaultWidth: 190,
    value: ({ device }) => device?.hardwareId,
  }),
  new DeviceAttribute({
    id: 'version',
    label: 'Agent version',
    defaultWidth: 80,
    value: ({ device }) => (device?.virtual ? '–' : device?.version),
  }),
  // The gateway a virtual device is reached through, named only to someone who can see it. Off by default; read with
  // the device's name (the virtual fields ride on that query while the flag is on).
  new DeviceAttribute({
    id: 'hostedBy',
    label: 'Gateway',
    query: 'deviceName',
    defaultWidth: 180,
    details: false, // the details page has its Hosting block
    feature: 'virtualDevices',
    value: ({ device }) =>
      device?.virtual
        ? device.hostedBy
          ? gatewayName((key, fallback) => i18n.t(key, { defaultValue: fallback }), device.hostedBy)
          : i18n.t('hostedBy.noGateway', { defaultValue: 'no gateway' })
        : undefined,
  }),
  // @TODO add attributes to the device model on graphql request
  ...ATTRIBUTES.map(
    a =>
      new DeviceAttribute({
        id: a.id,
        label: a.label,
        query: 'attributes',
        value: ({ device }) => device?.attributes[a.id],
        multiline: true,
      })
  ),
  new DeviceAttribute({
    id: 'initiatorPlatform',
    label: 'Platform',
    value: ({ session }) => session && INITIATOR_PLATFORMS[session.platform],
    column: false,
  }),
  new ServiceAttribute({
    id: 'license',
    label: 'License',
    value: ({ service }) => <LicenseChip license={service?.license} />,
  }),
  new ServiceAttribute({
    id: 'serviceLink',
    label: 'Service Key',
    query: 'serviceView',
    details: false,
    value: ({ service }) => (service?.link?.url && !service.link.web ? <pre>{service.link.code}</pre> : null),
  }),
  new ServiceAttribute({
    id: 'serviceAccess',
    label: 'Users',
    defaultWidth: 200,
    details: false,
    value: ({ device, service }) => <AvatarList users={device?.shared ? [device.owner] : service?.access} size={22} />,
  }),
  new ServiceAttribute({
    id: 'serviceLastReported',
    label: 'Last Reported',
    defaultWidth: 230,
    value: ({ service }) =>
      service?.state !== 'active' && service?.lastReported ? (
        <Duration startDate={service.lastReported} ago />
      ) : undefined,
  }),
  new ServiceAttribute({
    id: 'serviceCreated',
    label: 'Created',
    defaultWidth: 175,
    value: ({ service }) => <Timestamp date={service?.createdAt} />,
  }),
  new ServiceAttribute({
    id: 'serviceHost',
    label: 'Host',
    defaultWidth: 130,
    // A virtual device's service with no host of its own uses the device's (graphql answers null): never the gateway.
    value: ({ device, service }) =>
      managed(device) ? service?.host || (device?.virtual ? device.host || '–' : IP_PRIVATE) : undefined,
  }),
  new ServiceAttribute({
    id: 'servicePort',
    label: 'Port',
    defaultWidth: 130,
    // A multi-port service's ports and ranges, its first first (services/multiPortServices).
    value: ({ device, service }) => (managed(device) ? (isMultiPort(service) ? formatPorts(service?.ports) : service?.port) : undefined),
  }),
  new ServiceAttribute({
    id: 'serviceProtocol',
    label: 'Protocol',
    value: ({ service }) => service?.protocol,
  }),
  new ServiceAttribute({
    id: 'serviceType',
    label: 'Type',
    value: ({ service }) => service?.type,
  }),
  new ServiceAttribute({
    id: 'serviceDockerId',
    label: 'Docker ID',
    copyable: true,
    value: ({ service }) => service?.attributes.docker?.id,
  }),
  new ServiceAttribute({
    id: 'serviceDockerName',
    label: 'Docker name',
    value: ({ service }) => service?.attributes.docker?.name,
  }),
  new ServiceAttribute({
    id: 'serviceDockerImage',
    label: 'Docker image',
    value: ({ service }) => service?.attributes.docker?.image,
  }),
  new ServiceAttribute({
    id: 'presenceAddress',
    label: 'Presence',
    value: ({ service }) => service?.presenceAddress,
  }),
  new ServiceAttribute({
    id: 'serviceId',
    label: 'Service ID',
    copyable: true,
    value: ({ service }) => service?.id,
  }),
  new ServiceAttribute({
    id: 'serviceDeviceId',
    label: 'Device ID',
    copyable: true,
    defaultWidth: 180,
    value: ({ device }) => device?.id,
  }),
  new ConnectionAttribute({
    id: 'duration',
    label: 'Duration',
    value: ({ connection, session }) => {
      const start = connection?.startTime ? new Date(connection.startTime) : session?.timestamp
      const end =
        start && connection?.endTime && connection.endTime > start.getTime() ? new Date(connection.endTime) : undefined
      return start && <Duration startDate={start} endDate={end} />
    },
  }),
  new ConnectionAttribute({
    id: 'connection',
    label: 'Connection',
    value: ({ connection, session, application }) => {
      if (!connection) return null
      return connection.enabled
        ? connection.connecting
          ? i18n.t('connectionType.connecting', { defaultValue: 'Connecting...' })
          : connection.public
          ? connection.connectLink
            ? i18n.t('connectionType.persistentPublic', { defaultValue: 'Persistent public address' })
            : application?.reverseProxy
            ? i18n.t('connectionType.publicReverseProxy', { defaultValue: 'Public Reverse Proxy' })
            : i18n.t('connectionType.publicProxy', { defaultValue: 'Public Proxy' })
          : !connection.connected && !session
          ? i18n.t('connectionType.idle', { defaultValue: 'Idle - Connect on demand' })
          : session?.source === 'WEBSOCKET'
          ? i18n.t('connectionType.p2pWebsocket', { defaultValue: 'Peer to Peer WebSocket' })
          : connection.isP2P || session?.isP2P
          ? i18n.t('connectionType.p2p', { defaultValue: 'Peer to Peer' })
          : i18n.t('connectionType.localProxy', { defaultValue: 'Local Proxy' })
        : i18n.t('connectionType.inactive', { defaultValue: 'Inactive' })
    },
  }),
  new ConnectionAttribute({
    id: 'session',
    label: 'Connection',
    value: ({ session, connection }) =>
      connection
        ? null
        : session?.isP2P
        ? session?.source === 'WEBSOCKET'
          ? i18n.t('connectionType.p2pWebsocket', { defaultValue: 'Peer to Peer WebSocket' })
          : i18n.t('connectionType.p2p', { defaultValue: 'Peer to Peer' })
        : session?.manufacturer === 'ANONYMOUS'
        ? i18n.t('connectionType.publicReverseProxy', { defaultValue: 'Public Reverse Proxy' })
        : session?.manufacturer === 'KEY'
        ? i18n.t('connectionType.serviceKey', { defaultValue: 'Service Key' })
        : i18n.t('connectionType.proxy', { defaultValue: 'Proxy' }),
  }),
  // new ConnectionAttribute({
  //   id: 'security',
  //   label: 'Security',
  //   value: ({ connection, application }) => {
  //     if (!connection) return undefined

  //     if (connection.public)
  //       return connection.publicRestriction === IP_LATCH
  //         ? application?.reverseProxy
  //           ? 'Public randomized url'
  //           : 'This IP address only'
  //         : 'Public'

  //     return (
  //       <>
  //         <Icon name="shield-alt" type="solid" size="xxs" inlineLeft />
  //         {lanShared(connection) ? 'Zero Trust (LAN shared)' : 'Zero Trust'}
  //       </>
  //     )
  //   },
  // }),
  new ConnectionAttribute({
    id: 'bind',
    label: 'Bind Address',
    value: ({ connection }) => {
      if (lanShared(connection)) return connection?.ip
    },
  }),
  new ConnectionAttribute({
    id: 'restrict',
    label: 'Local Security',
    value: ({ connection }) => {
      if (lanShared(connection)) return lanShareRestriction(connection)
    },
  }),
]

const attributeLookup = toLookup<Attribute>(attributes, 'id')

export const masterAttributes = attributes.filter(a => a.type === 'MASTER')
export const deviceAttributes = attributes.filter(a => ['DEVICE', 'INSTANCE'].includes(a.type))
export const deviceAttributesAll = attributes.filter(a => ['DEVICE', 'INSTANCE', 'MASTER'].includes(a.type))
export const networkAttributes = attributes.filter(a => a.type === 'INSTANCE')
export const serviceAttributes = attributes.filter(a => a.type === 'SERVICE')
export const serviceAttributesAll = attributes.filter(a => ['SERVICE', 'MASTER'].includes(a.type))
export const restoreAttributes = attributes.filter(a => a.type === 'RESTORE')
export const connectionAttributes = attributes.filter(a => a.type === 'CONNECTION')

export function getAttribute(id: string): Attribute {
  return attributeLookup[id] || new Attribute({ id: 'unknown', label: 'Unknown' })
}
