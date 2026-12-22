import { createContext, useContext, useEffect, useState } from 'react'

export const AvatarContext = createContext(null)

export function useAvatar(path) {
  const avatars = useContext(AvatarContext)
  const [image, setImage] = useState()
  useEffect(() => {
    if (!path || !avatars) return
    return avatars(path, url => setImage({ path, url }))
  }, [avatars, path])
  return image?.path === path ? image?.url : null
}
