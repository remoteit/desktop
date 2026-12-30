// Logs keep only where a URL goes, never what it carries (an auth callback's code and state, an authorize URL's
// login_hint, a launch URL's user): the one rule the renderer's logs follow too, common/logSafeUrl.
export { logSafeUrl as withoutQuery } from '@common/logSafeUrl'
