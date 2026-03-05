import { useQuery } from '@tanstack/react-query'
import { db } from '@/lib/supabase'
import { useAuthStore } from '@/store/auth'

export function useLifeAreas() {
  const { user } = useAuthStore()

  const query = useQuery({
    queryKey: ['life_areas'],
    queryFn: async () => {
      const { data, error } = await db.lifeAreas.list()
      if (error) throw error
      return data ?? []
    },
    enabled: !!user,
    staleTime: Infinity, // Life areas rarely change
  })

  return {
    lifeAreas: query.data ?? [],
    isLoading: query.isLoading,
  }
}
