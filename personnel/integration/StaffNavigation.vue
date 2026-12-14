<template>
  <nav aria-label="人员与账号" class="staff-links">
    <a href="/staff/index.html?park=1">人员管理</a>
    <template v-if="user.token">
      <a
        class="account"
        href="/#/home"
        :title="user.displayName + ' · 业务首页'"
      >
        {{ user.displayName }}
      </a>
      <button type="button" :disabled="isLeaving" @click="signOut">
        退出登录
      </button>
    </template>
    <a v-else href="/staff/index.html?park=1&amp;return=screen">登录</a>
  </nav>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { ElMessage } from 'element-plus'
import useUserStore from '@/store/modules/user'

const user = useUserStore()
const isLeaving = ref(false)

async function signOut() {
  isLeaving.value = true
  try {
    await user.endSession()
    window.location.reload()
  } catch {
    ElMessage.error('退出失败，请检查本机服务后重试')
    isLeaving.value = false
  }
}
</script>

<style scoped>
.staff-links {
  display: flex;
  gap: 6px;
  align-items: center;
  pointer-events: auto;
}
.staff-links a,
.staff-links button {
  background: #112b34;
  color: #91f3de;
  font:
    600 13px/20px 'Microsoft YaHei',
    sans-serif;
  padding: 5px 11px;
  white-space: nowrap;
  border-radius: 6px;
  border: 1px solid #40736f;
  cursor: pointer;
  text-decoration: none;
}
.staff-links .account {
  max-width: 92px;
  text-overflow: ellipsis;
  overflow: hidden;
  color: #fff;
}
.staff-links a:hover,
.staff-links button:hover {
  background: #19444d;
}
@media (max-width: 760px) {
  .staff-links .account {
    display: none;
  }
}
</style>
