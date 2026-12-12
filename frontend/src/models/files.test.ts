import { describe, it, expect, vi, beforeEach } from 'vitest'

// The real module reaches the store through post(); the model needs only its names.
const { directUpload, postFile, UploadError, NOT_ENABLED, CANCELLED } = vi.hoisted(() => ({
  NOT_ENABLED: 'NOT_ENABLED',
  CANCELLED: 'CANCELLED',
  directUpload: vi.fn(),
  postFile: vi.fn(),
  UploadError: class extends Error {
    constructor(message: string, public code?: string, public reported?: boolean) {
      super(message)
    }
  },
}))
vi.mock('../services/directUpload', () => ({ directUpload, UploadError, NOT_ENABLED, CANCELLED }))
vi.mock('../services/post', () => ({ postFile }))
vi.mock('../services/graphQLRequest', () => ({ graphQLFiles: vi.fn() }))
const { graphQLDeleteFile } = vi.hoisted(() => ({ graphQLDeleteFile: vi.fn() }))
vi.mock('../services/graphQLMutation', () => ({ graphQLDeleteFile, graphQLModifyFile: vi.fn() }))
vi.mock('../services/get', () => ({ get: vi.fn() }))
const { fetchFileSizes } = vi.hoisted(() => ({ fetchFileSizes: vi.fn() }))
vi.mock('../services/fileStorage', () => ({ fetchFileSizes }))
vi.mock('../selectors/accounts', () => ({ selectActiveAccountId: () => 'acct' }))
vi.mock('../i18n', () => ({
  default: { t: (_key: string, options: any) => options.defaultValue.replace('{{message}}', options.message) },
}))

import files from './files'
import { heldRows, rowsOf } from '../test/cacheState'
import { forgetAccounts } from './accountScope'
import { heldCalls } from '../test/heldCalls'

const form: IFileForm = {
  name: 'run.sh',
  description: 'Runs it',
  executable: true,
  deviceIds: [],
  access: 'NONE',
  fileId: '',
  file: new File(['echo hi'], 'run.sh'),
  argumentDefinitions: [{ name: 'host', type: 'StringEntry', desc: 'Host' }],
}

let dispatch: any
const effects = () => (files as any).effects(dispatch)

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
  dispatch = { ui: { set: vi.fn() }, files: { fetchSingle: vi.fn() } }
  dispatch.files.uploadForm = (payload: any) => effects().uploadForm(payload)
})

describe('files.upload', () => {
  it('uploads directly with the form and the active account, then reads the file in that account', async () => {
    directUpload.mockResolvedValue({ fileId: 'f1' })
    expect(await effects().upload({ form, accountId: 'acct' })).toBe('f1')
    expect(directUpload.mock.calls[0][0]).toEqual({
      file: form.file,
      name: 'run.sh',
      accountId: 'acct',
      executable: true,
      shortDesc: 'Runs it',
      arguments: form.argumentDefinitions,
    })
    expect(postFile).not.toHaveBeenCalled()
    expect(dispatch.files.fetchSingle).toHaveBeenCalledWith({ fileId: 'f1', accountId: 'acct' })
    expect(dispatch.ui.set).toHaveBeenLastCalledWith({ fileUpload: undefined })
  })

  it('shows progress as whole percents per phase', async () => {
    directUpload.mockImplementation(async (_input, { onProgress }) => {
      onProgress({ phase: 'hashing', loaded: 0, total: 200 })
      onProgress({ phase: 'hashing', loaded: 1, total: 200 })
      onProgress({ phase: 'hashing', loaded: 200, total: 200 })
      onProgress({ phase: 'uploading', loaded: 100, total: 200 })
      return { fileId: 'f1' }
    })
    await effects().upload({ form, accountId: 'acct' })
    expect(dispatch.ui.set.mock.calls.map(call => call[0].fileUpload)).toEqual([
      { phase: 'hashing', percent: 0 },
      { phase: 'hashing', percent: 100 },
      { phase: 'uploading', percent: 50 },
      undefined,
    ])
  })

  it('falls back to /file/upload when the API does not offer direct uploads', async () => {
    directUpload.mockResolvedValue(NOT_ENABLED)
    postFile.mockResolvedValue({ data: { fileId: 'f2' } })
    expect(await effects().upload({ form, accountId: 'acct' })).toBe('f2')
    expect(postFile).toHaveBeenCalledWith(
      form.file,
      {
        accountId: 'acct',
        executable: true,
        shortDesc: 'Runs it',
        name: 'run.sh',
        arguments: JSON.stringify(form.argumentDefinitions),
      },
      '/file/upload'
    )
    expect(dispatch.files.fetchSingle).toHaveBeenCalledWith({ fileId: 'f2', accountId: 'acct' })
  })

  it("shows the server's refusal", async () => {
    directUpload.mockRejectedValue(
      new UploadError('Storage quota exceeded: delete old versions', 'STORAGE_QUOTA_EXCEEDED')
    )
    expect(await effects().upload({ form, accountId: 'acct' })).toBe('')
    expect(dispatch.ui.set).toHaveBeenCalledWith({
      errorMessage: 'Error uploading file: Storage quota exceeded: delete old versions',
    })
    expect(dispatch.files.fetchSingle).not.toHaveBeenCalled()
  })

  it('says nothing when the upload was cancelled', async () => {
    directUpload.mockImplementation(
      (_input, { signal }) =>
        new Promise((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(new UploadError('Upload cancelled', CANCELLED)))
        )
    )
    const result = effects().upload({ form, accountId: 'acct' })
    await effects().cancelUpload()
    expect(await result).toBe('')
    expect(dispatch.ui.set).not.toHaveBeenCalledWith(expect.objectContaining({ errorMessage: expect.anything() }))
  })
})

describe('what each file stores', () => {
  it('sizes merge into the account’s files; a file the API gave none for is left as it was', () => {
    const acct = heldRows([{ id: 'F1' }, { id: 'F2', storedSize: 7 }])
    const other = heldRows([{ id: 'F1' }])
    const state: any = { ids: { acct: acct.ids, other: other.ids }, items: { acct: acct.items, other: other.items } }
    const next = (files as any).reducers.setSizes(state, { accountId: 'acct', sizes: { F1: 5 } })
    expect(rowsOf(next, 'acct')).toEqual([
      { id: 'F1', storedSize: 5 },
      { id: 'F2', storedSize: 7 },
    ])
    expect(rowsOf(next, 'other')).toEqual([{ id: 'F1' }])
    const none = { ids: {}, items: {} }
    expect((files as any).reducers.setSizes(none, { accountId: 'acct', sizes: { F1: 5 } })).toEqual(none)
  })
})

describe('files.delete', () => {
  it('reads the files again in the account the file was deleted from', async () => {
    dispatch = { ui: { set: vi.fn() }, files: { fetch: vi.fn() } }
    graphQLDeleteFile.mockResolvedValue({ data: {} })
    await effects().delete({ fileId: 'f9', accountId: 'acct' })
    expect(graphQLDeleteFile).toHaveBeenCalledWith('f9')
    expect(dispatch.files.fetch).toHaveBeenCalledWith('acct')
  })
})

/* Each read of the files reads what they store after it, so two syncs overlapping read the sizes twice: the older answer
   may come last. */
describe('files.fetchSizes', () => {
  it('the newest read stands: an older one answering after it does not overwrite it', async () => {
    const answer = heldCalls(fetchFileSizes)
    dispatch.files.setSizes = vi.fn()
    const older = effects().fetchSizes('acct')
    const newer = effects().fetchSizes('acct')
    answer(1, { f1: 2 })
    await newer
    answer(0, { f1: 1 })
    await older
    expect(dispatch.files.setSizes.mock.calls).toEqual([[{ accountId: 'acct', sizes: { f1: 2 } }]])
  })

  it('an account forgotten while they are read gets nothing', async () => {
    const answer = heldCalls(fetchFileSizes)
    dispatch.files.setSizes = vi.fn()
    const read = effects().fetchSizes('acct')
    forgetAccounts(['acct'])
    answer(0, { f1: 1 })
    await read
    expect(dispatch.files.setSizes).not.toHaveBeenCalled()
  })
})
