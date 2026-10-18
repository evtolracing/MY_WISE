// src/hooks/useByokKeys.js
//
// The customer's own provider keys.
//
// Everything goes through the byok-keys edge function: the tables are closed
// to the browser, and a key is never returned once saved — the UI only ever
// has the provider, a label and the last four characters.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuthStore } from '@/store/auth'
import { invokeFunction } from '@/lib/functions'
import { toast } from '@/lib/toast'

export const byokKeys = { all: ['byok_keys'] }

export function useByokKeys() {
  const { user } = useAuthStore()
  const qc = useQueryClient()

  const query = useQuery({
    queryKey: byokKeys.all,
    queryFn: () => invokeFunction('byok-keys', { action: 'list' }),
    enabled: !!user,
    staleTime: 60_000,
  })

  const invalidate = () => qc.invalidateQueries({ queryKey: byokKeys.all })

  const saveKey = useMutation({
    mutationFn: (input) => invokeFunction('byok-keys', { action: 'save', ...input }),
    onSuccess: () => {
      toast.success('Key saved and verified.')
      invalidate()
    },
    // The message is the provider's own refusal, already turned into a
    // sentence by the function — repeating a generic one here would hide it.
    onError: (err) => toast.error(err.message),
  })

  const listModels = useMutation({
    mutationFn: (keyId) => invokeFunction('byok-keys', { action: 'models', key_id: keyId }),
    onError: (err) => toast.error(err.message),
  })

  const select = useMutation({
    mutationFn: ({ surface, keyId, model }) =>
      invokeFunction('byok-keys', { action: 'select', surface, key_id: keyId, model }),
    onSuccess: () => invalidate(),
    onError: (err) => toast.error(err.message),
  })

  const deleteKey = useMutation({
    mutationFn: (keyId) => invokeFunction('byok-keys', { action: 'delete', key_id: keyId }),
    onSuccess: () => {
      toast.success('Key removed.')
      invalidate()
    },
    onError: (err) => toast.error(err.message),
  })

  const data = query.data ?? {}

  return {
    keys: data.keys ?? [],
    selection: data.selection ?? null,
    providers: data.providers ?? [],
    isLoading: query.isLoading,
    saveKey: saveKey.mutateAsync,
    isSaving: saveKey.isPending,
    listModels: listModels.mutateAsync,
    isListingModels: listModels.isPending,
    select: select.mutate,
    deleteKey: deleteKey.mutate,
  }
}
