import { createApp } from 'vue'
import { connectPanel } from './connection'
import App from './ui/App.vue'

connectPanel()
createApp(App).mount('#app')
