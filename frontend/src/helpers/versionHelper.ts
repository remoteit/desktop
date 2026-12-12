import json from '../../package.json'

export const version = json.version

type Platform = {
  isElectron: boolean
  isRemote: boolean
  isIOS: boolean
  isAndroid: boolean
  environment(): string
}

export function fullVersion(browser: Platform) {
  let platform = 'Portal'
  if (browser.isElectron) platform = 'Desktop'
  if (browser.isRemote) platform = 'Remote'
  if (browser.isIOS) platform = 'IOS'
  if (browser.isAndroid) platform = 'Android'
  const dev = browser.environment() === 'development' ? 'Development' : ''
  return `${platform} Version ${json.version} ${dev}`
}

export function numericVersion() {
  return parseInt(version.replace(/\D/g, ''), 10)
}

export const floatVersion = parseFloat(version)