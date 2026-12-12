import { useSyncExternalStore } from 'react'
import { getBookmarks, subscribeBookmarks } from '../lib/storage/bookmarks'

export const useBookmarks = () => useSyncExternalStore(subscribeBookmarks, getBookmarks, getBookmarks)
