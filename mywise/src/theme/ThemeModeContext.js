import { createContext, useContext } from 'react'

/** Lets any component read or change the theme preference. */
export const ThemeModeContext = createContext(null)
export const useAppTheme = () => useContext(ThemeModeContext)
