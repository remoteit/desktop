import { addConnectionProps } from '../models/networks'
import { graphQLBasicRequest, graphQLRequestWithReason } from './graphQL'
import { store } from '../store'
import type { RequestFor } from '../selectors/signIns'

// `requestFor`: whose request it is, where the service is too new to be in the store and say so itself.
export async function graphQLSetAttributes(
  attributes: ILookup<string | number | undefined>,
  serviceId?: String,
  requestFor?: RequestFor
) {
  return await graphQLBasicRequest(
    ` mutation SetAttributes($attributes: Object!, $serviceId: String) {
        setAttributes(attributes: $attributes, serviceId: $serviceId)
      }`,
    { attributes: { $remoteit: attributes }, serviceId },
    false,
    requestFor
  )
}

export async function graphQLSetDeviceNotification(deviceID: string, settings: IDevice['notificationSettings']) {
  return await graphQLBasicRequest(
    ` mutation SetDeviceNotification($deviceID: String!, $emailNotifications: Boolean, $desktopNotifications: Boolean, $pushNotifications: Boolean, $pushCategories: [String!] ){
        setNotificationSettings(
          serviceId: $deviceID, 
          emailNotifications: $emailNotifications, 
          desktopNotifications: $desktopNotifications,
          pushNotifications: $pushNotifications,
          pushCategories: $pushCategories
        )
      }
    `,
    { ...settings, deviceID }
  )
}

// Which proxies to ask for (Test UI → Experimental): only sent when chosen, so an API without the argument is asked as
// before; none leaves it to the API stage's default.
const proxyFleet = () => store?.getState().ui.proxyFleet

// `requestFor`, for the requests about a connection (connect, disconnect, rate, its link): the account the connection
// is of, where the service is in no account's stored list to say whose it is (models/connections forConnection).
export async function graphQLConnect(serviceId: string, hostIP?: string, requestFor?: RequestFor) {
  const fleet = proxyFleet()
  return await graphQLBasicRequest(
    ` mutation Connect($serviceId: String!, $hostIP: String${fleet ? ', $proxyFleet: ProxyFleet' : ''}) {
        connect(serviceId: $serviceId, hostIP: $hostIP${fleet ? ', proxyFleet: $proxyFleet' : ''}) {
          id
          created
          host
          port
          reverseProxy
          timeout
        }
      }`,
    { serviceId, hostIP, ...(fleet ? { proxyFleet: fleet } : {}) },
    false,
    requestFor
  )
}

export async function graphQLDisconnect(serviceId: string, connectionId: string, requestFor?: RequestFor) {
  return await graphQLBasicRequest(
    ` mutation Disconnect($serviceId: String!, $connectionId: String!) {
        disconnect(serviceId: $serviceId, connectionId: $connectionId)
      }`,
    { serviceId, connectionId },
    false,
    requestFor
  )
}

export async function graphQLSurvey(serviceId: string, sessionId: string, quality: number, requestFor?: RequestFor) {
  return await graphQLBasicRequest(
    ` mutation Survey($serviceId: String!, $sessionId: String!, $quality: Int!) {
        rateConnection(serviceId: $serviceId, sessionId: $sessionId, quality: $quality)
      }`,
    { serviceId, sessionId, quality },
    false,
    requestFor
  )
}

// A refusal comes back with graphql's reason — a password on a link that is not a web one, say — for the owner to read.
export async function graphQLSetLink(
  params: { serviceId: string; password?: string | null; enabled?: boolean },
  requestFor?: RequestFor
) {
  const fleet = proxyFleet()
  return await graphQLRequestWithReason(
    ` mutation SetLink($serviceId: String!, $password: String, $enabled: Boolean${
      fleet ? ', $proxyFleet: ProxyFleet' : ''
    }) {
        setConnectLink(serviceId: $serviceId, password: $password, enabled: $enabled${
          fleet ? ', proxyFleet: $proxyFleet' : ''
        }) {
          url
          code
          enabled
          created
        }
      }`,
    { ...params, ...(fleet ? { proxyFleet: fleet } : {}) },
    requestFor
  )
}

export async function graphQLRemoveLink(serviceId: string, requestFor?: RequestFor) {
  return await graphQLBasicRequest(
    ` mutation RemoveLink($serviceId: String!) {
        removeConnectLink(serviceId: $serviceId)
      }`,
    { serviceId },
    false,
    requestFor
  )
}

export async function graphQLRename(serviceId: string, name: string) {
  return await graphQLBasicRequest(
    ` mutation Rename($serviceId: String!, $name: String!) {
        renameService(serviceId: $serviceId, name: $name)
      }`,
    { serviceId, name }
  )
}

// keepHosted (virtual devices): what becomes of the devices a gateway hosts — asked only of a gateway that hosts some,
// so an API without the argument is never sent it.
export async function graphQLDeleteDevice(deviceId: string, keepHosted?: boolean) {
  if (keepHosted !== undefined)
    return await graphQLBasicRequest(
      ` mutation DeleteDevice($deviceId: String!, $keepHosted: Boolean) {
          deleteDevice(deviceId: $deviceId, keepHosted: $keepHosted)
        }`,
      { deviceId, keepHosted }
    )
  return await graphQLBasicRequest(
    ` mutation DeleteDevice($deviceId: String!) {
        deleteDevice(deviceId: $deviceId)
      }`,
    { deviceId }
  )
}

export async function graphQLDeleteDevices(deviceId: string[]) {
  return await graphQLBasicRequest(
    ` mutation DeleteDevices($deviceId: [String!]) {
        deleteDevices(deviceId: $deviceId)
      }`,
    { deviceId }
  )
}

export async function graphQLUnShareDevice(params: IShareProps, requestFor?: RequestFor) {
  return await graphQLBasicRequest(
    ` mutation UnShare($deviceId: String!, $email: [String!]!) {
        share(deviceId: $deviceId, email: $email, action: REMOVE)
      }`,
    params,
    false,
    requestFor
  )
}

export async function graphQLShareDevice(params: IShareProps) {
  return await graphQLBasicRequest(
    ` mutation Share($deviceId: String!, $email: [String!]!, $scripting: Boolean, $services: [ServiceSharingOptions!]) {
        share(
          deviceId: $deviceId, 
          email: $email, 
          scripting: $scripting,
          services: $services
        )
      }`,
    params
  )
}

export async function graphQLSetOrganization(params: IOrganizationSettings & { accountId: string }) {
  return await graphQLBasicRequest(
    ` mutation SetOrganization($accountId: String, $name: String, $domain: String, $logoUrl: String, $providers: [AuthenticationProvider!]) {
        setOrganization(accountId: $accountId, name: $name, domain: $domain, logoUrl: $logoUrl, providers: $providers)
      }`,
    params
  )
}

// Asked as the sign-in that is to own it (`sub`, '' the page's own person): whoever creates an organization owns it.
export function graphQLCreateOrganization(name: string, submissionId: string, sub: string) {
  return graphQLRequestWithReason(
    `mutation CreateOrganization($name: String!, $submissionId: ID!) {
      createOrganization(name: $name, submissionId: $submissionId) {
        created
        license
        customRole { id name }
        organization { name standalone account { id email } }
      }
    }`,
    { name, submissionId },
    { sub }
  )
}

export function graphQLRequestOrganizationClosure(accountId: string) {
  return graphQLRequestWithReason(
    `mutation RequestOrganizationClosure($accountId: ID!) {
      requestOrganizationClosure(accountId: $accountId) { organizationId name devices }
    }`,
    { accountId }
  )
}

export function graphQLCloseOrganization(accountId: string, code: string) {
  return graphQLRequestWithReason(
    `mutation CloseOrganization($accountId: ID!, $code: String!) {
      closeOrganization(accountId: $accountId, code: $code)
    }`,
    { accountId, code }
  )
}

export async function graphQLSetIdentityProvider(params: IIdentityProviderSettings & { accountId: string }) {
  return await graphQLBasicRequest(
    ` mutation SetIdentityProvider($accountId: String, $enabled: Boolean, $type: String, $metadata: String, $clientId: String, $clientSecret: String, $issuer: String) {
        configureOrgIdentityProvider(
          accountId: $accountId,
          enabled: $enabled,
          type: $type,
          metadata: $metadata,
          clientId: $clientId,
          clientSecret: $clientSecret,
          issuer: $issuer
        )
      }`,
    params
  )
}

export async function graphQLRemoveOrganization() {
  return await graphQLBasicRequest(
    ` mutation {
        deleteOrganization
      }`
  )
}

export async function graphQLSetMembers(
  email: string[],
  accountId?: string,
  roleId?: IOrganizationRoleIdType,
  license?: ILicenseTypes
) {
  return await graphQLBasicRequest(
    ` mutation SetMember($accountId: String, $email: [String!]!, $roleId: ID, $license: LicenseOption) {
        setMember(accountId: $accountId, email: $email, roleId: $roleId, license: $license)
      }`,
    { accountId, email, roleId, license }
  )
}

export async function graphQLRemoveMembers(email: string[], accountId?: string) {
  return await graphQLBasicRequest(
    ` mutation RemoveMembers($accountId: String, $email: [String!]!) {
        removeMember(accountId: $accountId, email: $email)
      }`,
    { accountId, email }
  )
}

// `sub`: the sign-in whose membership it is ('' the page's own person) — said outright, since the organization's id
// alone names whichever sign-in serves its row, who may be another member of it.
export async function graphQLLeaveMembership(id: string, sub: string) {
  return await graphQLBasicRequest(
    ` mutation LeaveMembership($id: ID!) {
        leaveOrganization(id: $id)
      }`,
    { id },
    false,
    { sub }
  )
}

export async function graphQLClaimDevice(code: string, accountId?: string) {
  return await graphQLBasicRequest(
    ` mutation Claim($code: String!, $accountId: String) {
        claimDevice(code: $code, accountId: $accountId) {
          id
          name
        }
      }`,
    { code, accountId }
  )
}

export async function graphQLCreditCard(accountId?: string) {
  return await graphQLBasicRequest(
    ` mutation UpdateCreditCard($successUrl: String!, $cancelUrl: String!${accountId ? ', $accountId: String!' : ''}) {
        updateCreditCard(successUrl: $successUrl, cancelUrl: $cancelUrl${accountId ? ', accountId: $accountId' : ''}) {
          url
        }
      }`,
    {
      successUrl: window.location.href + '/success',
      cancelUrl: window.location.href,
      ...(accountId ? { accountId } : {}),
    }
  )
}

export async function graphQLSubscribe(params: IPurchase) {
  console.log('SUBSCRIBE: ' + JSON.stringify(params))
  return await graphQLBasicRequest(
    ` mutation Subscribe($licenseId: String, $priceId: String!, $quantity: Int, $successUrl: String!, $cancelUrl: String!) {
        createSubscription(licenseId: $licenseId, priceId: $priceId, quantity: $quantity, successUrl: $successUrl, cancelUrl: $cancelUrl) {
          url
        }
      }`,
    {
      ...params,
      successUrl: window.location.href + '/success',
      cancelUrl: window.location.href,
    }
  )
}

export async function graphQLUpdateSubscription(params: IPurchase) {
  console.log('UPDATE SUBSCRIPTION: ' + JSON.stringify(params))
  return await graphQLBasicRequest(
    ` mutation UpdateSubscription($licenseId: String, $priceId: String!, $quantity: Int) {
        updateSubscription(licenseId: $licenseId, priceId: $priceId, quantity: $quantity)
      }`,
    params
  )
}

export async function graphQLUnsubscribe(licenseId?: string) {
  console.log('UNSUBSCRIBE: ' + JSON.stringify(licenseId))
  return await graphQLBasicRequest(
    ` mutation Unsubscribe($licenseId: String) {
        cancelSubscription(licenseId: $licenseId)
      }`,
    { licenseId }
  )
}

// `ports` is named only when given: an API without multi-port services refuses a mutation naming it, and the form
// gives it only where the account has them (services/multiPortServices).
const portsParam = (ports?: string[]) => (ports ? ', $ports: [String!]' : '')
const portsArg = (ports?: string[]) => (ports ? '\n          ports: $ports,' : '')

export async function graphQLAddService(form: ICloudAddService) {
  return await graphQLBasicRequest(
    ` mutation AddService($deviceId: String!, $name: String, $application: Int, $host: String, $port: Int, $enabled: Boolean${portsParam(
      form.ports
    )}) {
        addService(
          deviceId: $deviceId,
          name: $name,
          application: $application,
          host: $host,
          port: $port,${portsArg(form.ports)}
          enabled: $enabled,
        ) {
          id
        }
      }`,
    form
  )
}

export async function graphQLUpdateService(form: ICloudUpdateService) {
  return await graphQLBasicRequest(
    ` mutation UpdateService($id: ID!, $name: String, $application: Int, $host: String, $port: Int, $enabled: Boolean, $presenceAddress: String${portsParam(
      form.ports
    )}) {
        updateService(
          id: $id,
          name: $name,
          application: $application,
          host: $host,
          port: $port,${portsArg(form.ports)}
          enabled: $enabled,
          presenceAddress: $presenceAddress
        ) {
          id
        }
      }`,
    form
  )
}

export async function graphQLRemoveService(id: string) {
  return await graphQLBasicRequest(
    ` mutation RemoveService($id: ID!) {
        removeService(id: $id)
      }`,
    { id }
  )
}

export async function graphQLReadNotice(id: string, value: boolean = true) {
  return await graphQLBasicRequest(
    ` mutation ReadNotice($id: String!, $value: Boolean!) {
        readNotice(id: $id, value: $value)
      }`,
    { id, value }
  )
}

export async function graphQLCreateRole(params: ICreateRole) {
  return await graphQLBasicRequest(
    ` mutation CreateRole($name: String, $grant: [RolePermission!], $revoke: [RolePermission!], $tag: ListFilter, $accountId: String) {
        createRole(name: $name, grant: $grant, revoke: $revoke, tag: $tag, accountId: $accountId) {
          id
        }
      }`,
    params
  )
}

export async function graphQLUpdateRole(params: ICreateRole) {
  return await graphQLBasicRequest(
    ` mutation UpdateRole($id: String!, $name: String, $grant: [RolePermission!], $revoke: [RolePermission!], $tag: ListFilter, $access: CustomRoleAccess, $accountId: String) {
        updateRole(id: $id, name: $name, grant: $grant, revoke: $revoke, tag: $tag, access: $access, accountId: $accountId) {
          id
        }
      }`,
    params
  )
}

export async function graphQLRemoveRole(id: string, accountId: string) {
  return await graphQLBasicRequest(
    ` mutation RemoveRole($id: String!, $accountId: String) {
        deleteRole(id: $id, accountId: $accountId)
      }`,
    { id, accountId }
  )
}

export async function graphQLSetTag(tag: { name: string; color: number }, accountId: string) {
  return await graphQLBasicRequest(
    ` mutation SetTag($tag: [TagInput!]!, $accountId: String) {
        setTag(tag: $tag, accountId: $accountId)
      }`,
    { tag, accountId }
  )
}

export async function graphQLAddDeviceTag(serviceId: string | string[], name: string | string[], accountId: string) {
  return await graphQLBasicRequest(
    ` mutation AddTag($serviceId: [String!]!, $name: [String!]!, $accountId: String) {
        addTag(serviceId: $serviceId, name: $name, accountId: $accountId)
    }`,
    { serviceId, name, accountId }
  )
}

export async function graphQLAddNetworkTag(networkId: string, name: string | string[]) {
  return await graphQLBasicRequest(
    ` mutation AddNetworkTag($networkId: String!, $name: [String!]!) {
        addNetworkTag(networkId: $networkId, name: $name)
    }`,
    { networkId, name }
  )
}

export async function graphQLRemoveDeviceTag(serviceId: string | string[], name: string, accountId: string) {
  return await graphQLBasicRequest(
    ` mutation RemoveTag($serviceId: [String!]!, $name: [String!]!, $accountId: String) {
        removeTag(serviceId: $serviceId, name: $name, accountId: $accountId)
    }`,
    { serviceId, name, accountId }
  )
}

export async function graphQLRemoveNetworkTag(networkId: string | string[], name: string) {
  return await graphQLBasicRequest(
    ` mutation RemoveNetworkTag($networkId: String!, $name: [String!]!) {
        removeNetworkTag(networkId: $networkId, name: $name)
    }`,
    { networkId, name }
  )
}

export async function graphQLRenameTag(from: string, to: string, accountId: string) {
  return await graphQLBasicRequest(
    ` mutation RenameTag($from: String!, $to: String!, $accountId: String) {
        renameTag(from: $from, to: $to, accountId: $accountId)
    }`,
    { from, to, accountId }
  )
}

export async function graphQLMergeTag(from: string, to: string, accountId: string) {
  return await graphQLBasicRequest(
    ` mutation MergeTag($from: String!, $to: String!, $accountId: String) {
        mergeTag(from: $from, to: $to, accountId: $accountId)
    }`,
    { from, to, accountId }
  )
}

export async function graphQLDeleteTag(name: string, accountId: string) {
  return await graphQLBasicRequest(
    ` mutation DeleteTag($name: [String!]!, $accountId: String) {
        deleteTag(name: $name, accountId: $accountId)
      }`,
    { name, accountId }
  )
}

export async function graphQLNotificationSettings(params: INotificationSetting) {
  return await graphQLBasicRequest(
    ` mutation NotificationSettings($emailNotifications: Boolean, $desktopNotifications: Boolean, $urlNotifications: Boolean, $notificationUrl: String, $pushNotifications: Boolean, $pushCategories: [String!], $restoreNotifications: Boolean) {
        setNotificationSettings(
          emailNotifications: $emailNotifications,
          desktopNotifications: $desktopNotifications,
          urlNotifications: $urlNotifications,
          notificationUrl: $notificationUrl,
          pushNotifications: $pushNotifications,
          pushCategories: $pushCategories,
          restoreNotifications: $restoreNotifications
        )
      }`,
    params
  )
}

// The page's own person's setting for one of their organizations — as them outright: the organization's id alone
// names whichever sign-in serves its row, and it is their settings that are read beside it.
export async function graphQLSetOrganizationNotificationSettings(
  organizationId: string,
  pushNotifications: boolean | null
) {
  return await graphQLBasicRequest(
    ` mutation SetOrganizationNotificationSettings($organizationId: ID!, $pushNotifications: Boolean) {
        setOrganizationNotificationSettings(organizationId: $organizationId, pushNotifications: $pushNotifications)
      }`,
    { organizationId, pushNotifications },
    false,
    { sub: '' }
  )
}

export async function graphQLRegisterPushToken(
  platform: 'ios' | 'android',
  token: string,
  apnsEnvironment: IApnsEnvironment,
  appVersion: string
) {
  return await graphQLBasicRequest(
    ` mutation RegisterPushToken($platform: String!, $token: String!, $apnsEnvironment: String!, $appVersion: String!) {
        registerPushToken(platform: $platform, token: $token, apnsEnvironment: $apnsEnvironment, appVersion: $appVersion)
      }`,
    { platform, token, apnsEnvironment, appVersion },
    true
  )
}

export async function graphQLUnregisterPushToken(token: string) {
  return await graphQLBasicRequest(
    ` mutation UnregisterPushToken($token: String!) {
        unregisterPushToken(token: $token)
      }`,
    { token },
    true
  )
}

export async function graphQLTransferDevice(params: ITransferProps) {
  return await graphQLBasicRequest(
    ` mutation TransferDevice($deviceId: String!, $email: String!) {
        transfer(
            deviceId: $deviceId,
            email: $email
          )
        }`,
    {
      deviceId: params.device?.id,
      email: params.email,
    }
  )
}

export async function graphQLTransferDevices(deviceIds: string[], email: string) {
  return await graphQLBasicRequest(
    ` mutation TransferDevices($deviceIds: [String!], $email: String!) {
        transfer(deviceIds: $deviceIds, email: $email)
      }`,
    { deviceIds, email }
  )
}

export async function graphQLUpdateNetwork(params: INetwork) {
  return await graphQLBasicRequest(
    ` mutation UpdateNetwork($id: String!, $name: String) {
        updateNetwork(id: $id, name: $name) {
          id
        }
      }`,
    params
  )
}

export async function graphQLAddNetwork(name: string, accountId: string) {
  return await graphQLBasicRequest(
    ` mutation CreateNetwork($accountId: String, $name: String) {
        createNetwork(accountId: $accountId, name: $name) {
          id
        }
      }`,
    {
      name,
      accountId,
    }
  )
}

export async function graphQLDeleteNetwork(networkId: string) {
  return await graphQLBasicRequest(
    ` mutation DeleteNetwork($networkId: String!) {
        deleteNetwork(id: $networkId) 
      }`,
    {
      networkId,
    }
  )
}

export async function graphQLSetConnection(props: addConnectionProps) {
  return await graphQLBasicRequest(
    ` mutation SetConnection(
        $networkId: String!,
        $serviceId: String!,
        $port: Int,
        $name: String,
      ) {
        addNetworkConnection(networkId: $networkId, serviceId: $serviceId, port: $port, name: $name)
      }`,
    props
  )
}

export async function graphQLRemoveConnection(networkId: string, serviceId: string) {
  return await graphQLBasicRequest(
    ` mutation RemoveConnection($networkId: String!, $serviceId: String!) {
        removeNetworkConnection(networkId: $networkId, serviceId: $serviceId)
      }`,
    { networkId, serviceId }
  )
}

export async function graphQLAddNetworkShare(networkId: string, email: string[] | string) {
  return await graphQLBasicRequest(
    ` mutation AddNetworkShare($networkId: String!, $email: [String!]!) {
        addNetworkShare(networkId: $networkId, email: $email)
      }`,
    { networkId, email }
  )
}

export async function graphQLRemoveNetworkShare(networkId: string, email: string[] | string) {
  return await graphQLBasicRequest(
    ` mutation RemoveNetworkShare($networkId: String!, $email: [String!]!) {
        removeNetworkShare(networkId: $networkId, email: $email)
      }`,
    { networkId, email }
  )
}

export async function graphQLAddCustomer(email: string[], resellerId?: string) {
  return await graphQLBasicRequest(
    ` mutation AddCustomer($resellerId: String!, $email: [String!]!) {
        addCustomer(resellerId: $resellerId, email: $email)
      }`,
    { resellerId, email }
  )
}

export async function graphQLRemoveCustomer(email: string[], resellerId?: string) {
  return await graphQLBasicRequest(
    ` mutation RemoveCustomer($resellerId: String!, $email: [String!]!) {
        removeCustomer(resellerId: $resellerId, email: $email)
      }`,
    { resellerId, email }
  )
}

export async function graphQLLeaveReseller() {
  return await graphQLBasicRequest(
    ` mutation LeaveReseller {
        leaveReseller
      }`
  )
}

export async function graphQLDeleteFile(fileId: string) {
  return await graphQLBasicRequest(
    ` mutation DeleteFile($fileId: String!) {
        deleteFile(fileId: $fileId)
      }`,
    { fileId }
  )
}

export async function graphQLModifyFile(params: {
  fileId: string
  name?: string
  shortDesc?: string
  longDesc?: string
}) {
  return await graphQLBasicRequest(
    ` mutation ModifyFile($fileId: String!, $name: String, $shortDesc: String, $longDesc: String) {
        modifyFile(fileId: $fileId, name: $name, shortDesc: $shortDesc, longDesc: $longDesc)
      }`,
    params
  )
}

export async function graphQLSetJob(params: {
  fileId: string
  jobId?: string
  arguments?: IArgumentValue[]
  tagFilter?: ITagFilter
  deviceIds?: string[]
}) {
  return await graphQLBasicRequest(
    ` mutation SetJob($fileId: String!, $jobId: String, $arguments: [ArgumentInput!], $tagFilter: ListFilter, $deviceIds: [String!]) {
        setJob(fileId: $fileId, jobId: $jobId, arguments: $arguments, tagFilter: $tagFilter, deviceIds: $deviceIds)
      }`,
    params
  )
}

// The run's options (services/jobRunOptions) only where there are any: an API without them is asked as before.
export async function graphQLStartJob(jobId: string, options?: ILookup<number>) {
  if (options && Object.keys(options).length)
    return await graphQLBasicRequest(
      ` mutation StartJob($jobId: String, $options: JobRunOptions) {
          startJob(jobId: $jobId, options: $options)
        }`,
      { jobId, options }
    )
  return await graphQLBasicRequest(
    ` mutation StartJob($jobId: String) {
        startJob(jobId: $jobId)
      }`,
    { jobId }
  )
}

export async function graphQLCancelJob(jobId?: string) {
  return await graphQLBasicRequest(
    ` mutation CancelJob($jobId: String) {
        cancelJob(jobId: $jobId)
      }`,
    { jobId }
  )
}

export async function graphQLDeleteJob(jobId: string) {
  return await graphQLBasicRequest(
    ` mutation DeleteJob($jobId: String!) {
        deleteJob(jobId: $jobId)
      }`,
    { jobId }
  )
}

export async function graphQLRentANode(data: string[]) {
  return await graphQLBasicRequest(
    ` mutation RentANode($data: [String!]!) {
        rentANode(data: $data)
      }`,
    { data }
  )
}

export async function graphQLRequestAdminPromotion(userId: string) {
  return await graphQLBasicRequest(
    ` mutation RequestAdminPromotion($userId: String!) {
        requestAdminPromotion(userId: $userId)
      }`,
    { userId },
    false,
    { sub: '' }
  )
}

export async function graphQLConfirmAdminPromotion(token?: string, code?: string) {
  return await graphQLBasicRequest(
    ` mutation ConfirmAdminPromotion($token: String, $code: String) {
        confirmAdminPromotion(token: $token, code: $code)
      }`,
    { token, code },
    false,
    { sub: '' }
  )
}

export async function graphQLRemoveAdmin(userId: string) {
  return await graphQLBasicRequest(
    ` mutation RemoveAdmin($userId: String!) {
        removeAdmin(userId: $userId)
      }`,
    { userId },
    false,
    { sub: '' }
  )
}

export async function graphQLAddEnterpriseCustomer(email: string) {
  return await graphQLBasicRequest(
    ` mutation AddEnterpriseCustomer($email: String!) {
        addEnterpriseCustomer(email: $email) {
          userId
          email
          name
          deviceCount
          memberCount
          licenseId
          created
        }
      }`,
    { email },
    false,
    { sub: '' }
  )
}

export async function graphQLRemoveEnterpriseCustomer(userId: string) {
  return await graphQLBasicRequest(
    ` mutation RemoveEnterpriseCustomer($userId: String!) {
        removeEnterpriseCustomer(userId: $userId)
      }`,
    { userId },
    false,
    { sub: '' }
  )
}

// Add-on licence grants. `expiration` is a String on purpose — the API parses it strictly (a
// malformed date is refused rather than read as open-ended); undefined leaves an existing grant's
// expiry alone, null clears it.
export async function graphQLAddAddonCustomer(product: string, email: string, expiration?: string | null) {
  return await graphQLBasicRequest(
    ` mutation AddAddonCustomer($product: String!, $email: String!, $expiration: String) {
        addAddonCustomer(product: $product, email: $email, expiration: $expiration) {
          productId
          userId
          email
          name
          deviceCount
          memberCount
          licenseId
          created
          expiration
        }
      }`,
    { product, email, expiration },
    false,
    { sub: '' }
  )
}

export async function graphQLRemoveAddonCustomer(product: string, userId: string) {
  return await graphQLBasicRequest(
    ` mutation RemoveAddonCustomer($product: String!, $userId: String!) {
        removeAddonCustomer(product: $product, userId: $userId)
      }`,
    { product, userId },
    false,
    { sub: '' }
  )
}

export async function graphQLAdminUpdateEmail(from: string, to: string) {
  return await graphQLBasicRequest(
    ` mutation UpdateEmail($from: String!, $to: String!) {
        updateEmail(from: $from, to: $to)
      }`,
    { from, to },
    false,
    { sub: '' }
  )
}

export async function graphQLAdminDeleteUser(id: string, force: boolean = false) {
  return await graphQLBasicRequest(
    ` mutation AdminDeleteUser($id: String!, $force: Boolean) {
        adminDeleteUser(id: $id, force: $force)
      }`,
    { id, force },
    false,
    { sub: '' }
  )
}

const NOTICE_FIELDS = ` id type title body preview image link stage language enabled from until modified `

export async function graphQLCreateNotice(notice: INoticeInput) {
  return await graphQLBasicRequest(
    ` mutation CreateNotice($notice: NoticeInput!) {
        createNotice(notice: $notice) {${NOTICE_FIELDS}}
      }`,
    { notice },
    false,
    { sub: '' }
  )
}

export async function graphQLUpdateNotice(id: string, notice: INoticeInput) {
  return await graphQLBasicRequest(
    ` mutation UpdateNotice($id: String!, $notice: NoticeInput!) {
        updateNotice(id: $id, notice: $notice) {${NOTICE_FIELDS}}
      }`,
    { id, notice },
    false,
    { sub: '' }
  )
}

export async function graphQLDeleteNotice(id: string) {
  return await graphQLBasicRequest(
    ` mutation DeleteNotice($id: String!) {
        deleteNotice(id: $id)
      }`,
    { id },
    false,
    { sub: '' }
  )
}
