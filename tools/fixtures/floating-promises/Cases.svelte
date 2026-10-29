<script lang="ts" module>
  // 模块脚本里的导出，供别的 .svelte 具名导入。
  export async function moduleLoad(): Promise<void> {}
</script>

<script lang="ts">
  import { load, plain } from './cases.ts'
  import Child from './Child.svelte'
  import { childLoad } from './Child.svelte'

  interface Props {
    rows: { id: number; run: () => Promise<void> }[]
    onSave?: () => Promise<void>
  }
  let { rows, onSave }: Props = $props()

  let ready = $state(false)

  async function save(): Promise<void> {
    await load()
  }
  function syncThing(): void {}

  $effect(() => {
    load() // expect: floating
    void load() // expect: ok
    childLoad() // expect: floating
    moduleLoad() // expect: floating
    onSave?.() // expect: floating
    syncThing() // expect: ok
    plain() // expect: ok
    ready = true
  })

  function handlerWithBody(): void {
    save() // expect: floating
    save().catch(() => {}) // expect: ok
  }
</script>

<!-- 脚本之外的字符在虚拟文件里被换成空格，所以上面的 行:列 与原文件一致；下面是模板里的事件处理器。 -->
<button onclick={() => save()}>表达式体返回 Promise</button> <!-- expect: floating -->
<button onclick={() => void save()}>void</button> <!-- expect: ok -->
<button onclick={() => save().catch(() => {})}>catch</button> <!-- expect: ok -->
<button onclick={() => save().then(() => {}, () => {})}>then 双参</button> <!-- expect: ok -->
<button onclick={() => save().then(() => {})}>then 单参</button> <!-- expect: floating -->
<button onclick={save}>函数引用，返回 Promise</button> <!-- expect: floating -->
<button onclick={handlerWithBody}>函数引用，返回 void</button> <!-- expect: ok -->
<button onclick={async () => { await save() }}>async 处理器</button> <!-- expect: floating -->
<button onclick={() => { syncThing() }}>块体，同步调用</button> <!-- expect: ok -->
<button onclick={() => { save() }}>块体里的裸调用</button> <!-- expect: floating -->
<button onclick={() => { return save() }}>块体 return 一个 Promise</button> <!-- expect: floating -->
<button onclick={() => { void save() }}>块体 void</button> <!-- expect: ok -->
<svelte:window onkeydown={() => save()} /> <!-- expect: floating -->
<!-- floating-ok: 夹具：模板里的豁免，注释在上一行 -->
<button onclick={() => save()}>豁免</button> <!-- expect: ok -->
<button onclick={() => save()}>同一行豁免</button> <!-- floating-ok: 夹具 --> <!-- expect: ok -->

{#each rows as row, i (row.id)}
  {@const label = `行 ${i}`}
  <button onclick={() => row.run()}>{label}</button> <!-- expect: floating -->
  <button onclick={() => void row.run()}>{label}</button> <!-- expect: ok -->
{/each}

{#if ready}
  <button onclick={() => onSave?.()}>可选调用</button> <!-- expect: floating -->
{:else if rows.length > 0}
  <button onclick={() => syncThing()}>同步</button> <!-- expect: ok -->
{/if}

{#snippet again(n: number)}
  <button onclick={() => load().then(() => n)}>片段里的处理器</button> <!-- expect: floating -->
{/snippet}

<Child onDone={() => save()} /> <!-- expect: floating -->
<Child onDone={() => void save()} /> <!-- expect: ok -->
<Child onDone={handlerWithBody} /> <!-- expect: ok -->
<Child loader={save} /> <!-- expect: floating -->
<Child loader={() => void save()} /> <!-- expect: ok -->
<Child label="x" count={3} /> <!-- expect: ok -->
<Child onAsync={save} /> <!-- expect: ok -->
