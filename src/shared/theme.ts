/**
 * 다크 모드를 켜고 끈다. 화면 전체를 찍어 두고 겹쳐 바꿔 페이드된다(index.css의 ::view-transition).
 * 지원하지 않는 브라우저거나 움직임 줄이기면 바로 바꾼다. update는 같이 바뀌어야 할 화면(버튼 아이콘 등)을 그린다
 */
export function applyDark(dark: boolean, themeColor: string, update?: () => void) {
  const apply = () => {
    document.documentElement.classList.toggle('dark', dark)
    const meta = document.querySelector<HTMLMetaElement>('meta[name=theme-color]')
    if (meta) meta.content = themeColor
    update?.()
  }
  if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(apply)
  else apply()
}
