import axios, { AxiosResponse } from 'axios'
import { DEMO_SCRIPT_URL, BINARY_DATA_TOKEN } from '../constants'
import { createModel } from '@rematch/core'
import { graphQLFiles } from '../services/graphQLRequest'
import { graphQLDeleteFile, graphQLModifyFile } from '../services/graphQLMutation'
import { RootModel } from '.'
import { accountReached, forgetsAccounts, newestReads, startOf } from './accountScope'
import { detailKey, readList, loadsNow } from './lists'
import { Cache, cacheComplete, cacheDrop, cacheListed, cacheItems, cacheOf, cacheWrite, listAsRead } from './itemCache'
import { postFile } from '../services/post'
import { get } from '../services/get'
import { fetchFileSizes } from '../services/fileStorage'
import { directUpload, NOT_ENABLED, CANCELLED, UploadError, UploadProgress } from '../services/directUpload'
import i18n from '../i18n'

type FilesState = {
  /** Each account's list: its files' ids, in its order — each file as the account's cache holds it (`items`). */
  ids: ILookup<string[]>
  /** Each account's files as read, by id, each with the stamp of the read that wrote it (models/itemCache). */
  items: ILookup<Cache<IFile>>
}

export const initialForm: IFileForm = {
  name: '',
  description: '',
  executable: true,
  tag: { operator: 'ALL', values: [] },
  deviceIds: [],
  access: 'NONE',
  fileId: '',
  script: '',
  argumentDefinitions: [],
  argumentValues: [],
}

// Kept out of the store: an AbortController is not state, and cancel stops every upload in progress.
const uploads = new Set<AbortController>()
// What each account's files store, as the newest read of it said: every read of the files reads it after them, so two
// syncs overlapping read it twice (accountScope newestReads).
const sizeReads = newestReads()

const defaultState: FilesState = {
  ids: {},
  items: {},
}

export default createModel<RootModel>()({
  state: { ...defaultState },
  effects: dispatch => ({
    // The answer lands before the read is over, so its account never shows as read with nothing in it.
    async fetch(accountId: string) {
      const read = await readList(
        dispatch,
        { list: 'files', key: accountId },
        async current => {
          const result = await graphQLFiles(accountId)
          if (result === 'ERROR' || !current()) return undefined
          const files = await dispatch.files.parse(result)
          // No account in the answer (not reached yet, or no longer): no read — nothing written, nothing found gone.
          if (!current() || !Array.isArray(files)) return undefined
          console.log('LOADED FILES', accountId, files)
          // The account's whole list: those it leaves out are gone, as of when it was sent (models/itemCache).
          await dispatch.files.write({ accountId, files, at: startOf(result), list: 'replace' })
          return true
        },
        { replaces: true }
      )
      if (read) dispatch.files.fetchSizes(accountId)
    },
    /** `fresh`: an explicit Refresh — the read of it out now (stalled, perhaps) let go of, this one counted instead. */
    async fetchSingle({ accountId, fileId, fresh }: { accountId: string; fileId: string; fresh?: boolean }) {
      // A read of its own, apart from the list — reading the list again never voids it — and of its account: only that
      // account forgotten or let in voids it (models/lists).
      const read = await readList(
        dispatch,
        { list: 'files', key: detailKey(accountId, `file:${fileId}`) },
        async current => {
          const result = await graphQLFiles(accountId, [fileId])
          if (result === 'ERROR' || !current()) return undefined
          const files = await dispatch.files.parse(result)
          // No account in the answer (not reached yet, or no longer): no read — nothing written, nothing found gone.
          if (!current() || !Array.isArray(files)) return undefined
          // Into the cache — or, asked for by its id and not found, gone — where newer than what it holds of the file
          // (models/itemCache).
          const file = files?.find(f => f.id === fileId)
          await dispatch.files.write({
            accountId,
            files: file ? [file] : [],
            at: startOf(result),
            list: 'add',
            drop: file ? [] : [fileId],
          })
          return true
        },
        { part: true, replaces: fresh }
      )
      if (read) dispatch.files.fetchSizes(accountId)
    },
    // What each file stores, all its versions (services/fileStorage): read on its own and silently, so an API without
    // it lists files as before.
    async fetchSizes(accountId: string) {
      const current = sizeReads(accountId)
      const sizes = await fetchFileSizes(accountId)
      if (sizes && typeof sizes === 'object' && current()) dispatch.files.setSizes({ accountId, sizes })
    },
    async fetchIfEmpty(accountId: string, state) {
      if (loadsNow(state, 'files', accountId)) dispatch.files.fetch(accountId)
    },
    async parse(result: AxiosResponse<any>): Promise<IFile[]> {
      const data = result.data?.data?.login?.account
      return data?.files.map(file => ({ ...file, versions: file.versions.items }))
    },
    async upload({ form, accountId }: { form: IFileForm; accountId: string }): Promise<string> {
      if (!form.file) return ''

      const controller = new AbortController()
      uploads.add(controller)

      let shown = ''
      const onProgress = ({ phase, loaded, total }: UploadProgress) => {
        const percent = total ? Math.floor((loaded / total) * 100) : 100
        if (`${phase}${percent}` === shown) return
        shown = `${phase}${percent}`
        dispatch.ui.set({ fileUpload: { phase, percent } })
      }

      try {
        const result = await directUpload(
          {
            file: form.file,
            name: form.name,
            accountId,
            executable: form.executable,
            shortDesc: form.description,
            arguments: form.argumentDefinitions?.length ? form.argumentDefinitions : undefined,
          },
          { onProgress, signal: controller.signal }
        )
        const fileId = result === NOT_ENABLED ? await dispatch.files.uploadForm({ form, accountId }) : result.fileId
        console.log('UPLOADED FILE', { name: form.name, direct: result !== NOT_ENABLED, fileId })
        if (!fileId) return ''
        await dispatch.files.fetchSingle({ fileId, accountId })
        return fileId
      } catch (error) {
        const uploadError = error instanceof UploadError ? error : undefined
        console.error('UPLOAD FILE FAILED', error)
        if (uploadError?.code !== CANCELLED && !uploadError?.reported)
          dispatch.ui.set({
            errorMessage: i18n.t('notices:file.uploadError', {
              message: (error as Error)?.message,
              defaultValue: 'Error uploading file: {{message}}',
            }),
          })
        return ''
      } finally {
        uploads.delete(controller)
        if (!uploads.size) dispatch.ui.set({ fileUpload: undefined })
      }
    },
    // The whole file in one POST, for an API without direct uploads; its body limit caps the file size.
    async uploadForm({ form, accountId }: { form: IFileForm; accountId: string }): Promise<string> {
      if (!form.file) return ''
      const data: Record<string, any> = {
        accountId,
        executable: form.executable,
        shortDesc: form.description,
        name: form.name,
      }
      if (form.argumentDefinitions?.length) data.arguments = JSON.stringify(form.argumentDefinitions)

      dispatch.ui.set({ fileUpload: { phase: 'uploading' } })
      const result = await postFile(form.file, data, `/file/upload`)
      if (result === 'ERROR') return ''
      return result?.data.fileId
    },
    async cancelUpload() {
      uploads.forEach(controller => controller.abort())
    },
    async download(fileId: string) {
      const result = await get(`/file/download/${fileId}`)
      if (result === 'ERROR') return

      const contentType = result.headers['content-type']
      if (!result.data && contentType === 'application/octet-stream') {
        result.data = BINARY_DATA_TOKEN
      }

      console.log('DOWNLOADED FILE', result)
      return result.data
    },
    async downloadDemoScript() {
      try {
        const result = await axios.get(DEMO_SCRIPT_URL)
        return result.data
      } catch (error) {
        console.error('Error downloading demo script', error)
        return
      }
    },
    async delete({ fileId, accountId }: { fileId: string; accountId: string }) {
      console.log('DELETE FILE', fileId)

      const result = await graphQLDeleteFile(fileId)
      if (result === 'ERROR') {
        dispatch.ui.set({ errorMessage: i18n.t('notices:file.deleteError', { defaultValue: 'Error deleting file' }) })
        return
      }

      await dispatch.files.fetch(accountId)
    },
    async updateMetadata({
      accountId,
      ...params
    }: {
      fileId: string
      name?: string
      shortDesc?: string
      accountId: string
    }) {
      console.log('UPDATE FILE METADATA', params)
      const result = await graphQLModifyFile(params)
      if (result === 'ERROR') {
        dispatch.ui.set({ errorMessage: i18n.t('notices:file.updateError', { defaultValue: 'Error updating file' }) })
        return false
      }

      await dispatch.files.fetchSingle({ fileId: params.fileId, accountId })
      return true
    },
    /** THE write of an account's files (models/itemCache): each as a read stamped `at` found it, where no older than
     *  what is held; the list replaced by what the read lists — those it leaves out gone where it is newer than what
     *  is held of them — or added to. To the account named, while it is reached (accountScope). */
    async write(
      params: { accountId: string; files: IFile[]; at: number; list: 'replace' | 'add'; drop?: string[] },
      state
    ) {
      if (!accountReached(state, params.accountId)) return
      dispatch.files.cache({ ...params, drop: params.drop || [] })
    },
    // An older build's stored lists, as caches and ids (models/itemCache): read as of before this run.
    async migrate(_: void, state) {
      const legacy = (state.files as any)?.all as ILookup<IFile[]> | undefined
      if (!legacy || state.files.items) return
      dispatch.files.set({
        ids: Object.fromEntries(Object.entries(legacy).map(([id, files]) => [id, files.map(f => f.id)])),
        items: Object.fromEntries(Object.entries(legacy).map(([id, files]) => [id, cacheOf(files)])),
        all: undefined,
      } as any)
    },
  }),
  reducers: {
    ...forgetsAccounts('files'),
    cache(
      state,
      {
        accountId,
        files,
        at,
        list,
        drop,
      }: { accountId: string; files: IFile[]; at: number; list: 'replace' | 'add'; drop: string[] }
    ) {
      const read = files.map(f => f.id)
      let items = cacheDrop(cacheWrite(state.items?.[accountId], files, at), drop, at)
      // The account's whole list: those it leaves out are gone (models/itemCache).
      if (list === 'replace') items = cacheComplete(items, read, at)
      // Read on its own (one just uploaded): a member of the list till a list read since leaves it out.
      else items = cacheListed(items, read, at)
      const held = state.ids?.[accountId] || []
      // A file read on its own and new to the list goes first, as one just made does.
      const ids =
        list === 'replace' ? listAsRead(items, held, read, at) : [...read.filter(id => !held.includes(id)), ...held]
      state.items = { ...state.items, [accountId]: items }
      state.ids = { ...state.ids, [accountId]: ids.filter(id => items[id]?.item) }
      return state
    },
    // What each file stores: a change to the files held, as of now.
    setSizes(state, { accountId, sizes }: { accountId: string; sizes: ILookup<number> }) {
      const files = cacheItems(state.items?.[accountId]).filter(file => file.id in sizes)
      if (!files.length) return state
      // Its size alone: each file keeps the stamp of the read that wrote it, so no read of its details is refused for it.
      const items = { ...state.items[accountId] }
      for (const file of files) items[file.id] = { ...items[file.id], item: { ...file, storedSize: sizes[file.id] } }
      state.items = { ...state.items, [accountId]: items }
      return state
    },
    reset(state) {
      state = { ...defaultState }
      return state
    },
    set(state, params: Partial<FilesState>) {
      Object.keys(params).forEach(key => (state[key] = params[key]))
      return state
    },
  },
})
