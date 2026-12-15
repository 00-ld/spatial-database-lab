import { createApp, type App } from 'vue'
import ElementPlus from 'element-plus'
import zhCn from 'element-plus/dist/locale/zh-cn.mjs'
import 'element-plus/dist/index.css'
import 'virtual:svg-icons-register'
import components from '@/components'
import pinia from '@/store'
import router from '@/router'
import useUserStore from '@/store/modules/user'
import { GET_TOKEN } from '@/utils/token'

function connectScene() {
  const mount = document.getElementById('scene')
  if (!mount) return
  let scene: App | undefined
  let pending = false
  async function openScene() {
    if (!mount || scene || pending || location.hash !== '#scene') return
    if (document.getElementById('workspace')?.hidden !== false || !GET_TOKEN())
      return
    pending = true
    mount.textContent = '正在加载三维园区…'
    try {
      const { default: Screen } = await import('@/views/screen/index.vue')
      await router.replace('/screen')
      if (
        router.currentRoute.value.path !== '/screen' ||
        !GET_TOKEN() ||
        document.getElementById('workspace')?.hidden !== false
      )
        return
      const app = createApp(Screen)
      app.use(pinia)
      useUserStore(pinia).token = GET_TOKEN() || ''
      app.use(ElementPlus, { locale: zhCn })
      app.use(components)
      app.use(router)
      app.mount(mount)
      scene = app
    } catch (error) {
      mount.textContent = '三维场景加载失败，请检查本机服务后重新进入。'
      console.error(
        '三维场景初始化失败',
        error instanceof Error ? error.name : 'Error',
      )
    } finally {
      pending = false
    }
  }
  window.addEventListener('park:scene', openScene)
  window.addEventListener('park:session', () => {
    scene?.unmount()
    scene = undefined
    useUserStore(pinia).token = GET_TOKEN() || ''
  })
  new ResizeObserver(() => {
    if (scene && mount.clientWidth) window.dispatchEvent(new Event('resize'))
  }).observe(mount)
  void openScene()
}
connectScene()
