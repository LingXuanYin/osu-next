<script lang="ts" module>
  export async function childLoad(): Promise<void> {}
</script>

<script lang="ts">
  let { onDone, loader, onAsync }: { onDone?: () => void; loader?: () => void; onAsync?: () => Promise<void>; label?: string; count?: number } = $props()
  // 接收 Promise 的 prop：对方的调用点就是它自己的表达式语句，由那里去查；父组件传 async 函数不算悬空。
  $effect(() => {
    void onAsync?.()
  })
</script>

<button onclick={() => onDone?.()}>子组件</button> <!-- expect: ok -->
