import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compatibleVersion, checkPluginPath, validateContract } from '../src/plugins/manifest.ts'
import { parseExternalManifest } from '../src/plugins/runtimeLoader.ts'
import { App } from '../src/App.ts'
import { Plugin, PluginManager } from '../src/plugins/plugins.ts'
import { TestOpfsVault } from './support/opfs.ts'
import { Workspace } from '../src/workspace/workspace.ts'

test('external declarations reject unsupported execution, permissions and path escapes', () => {
  const valid = { id:'demo', name:'Demo', description:'', version:'1.0.0', apiVersion:1, execution:'host', entry:'main.js', permissions:[] }
  assert.equal(parseExternalManifest(JSON.stringify(valid), 'demo').defaultEnabled, false)
  for (const patch of [{core:true}, {execution:'sandbox'}, {apiVersion:2}, {permissions:['all']}, {vaultPaths:['../notes']}, {vaultPaths:['.cnote/**']}, {networkOrigins:['http://example.com']}])
    assert.throws(() => parseExternalManifest(JSON.stringify({...valid,...patch}), 'demo'))
  for (const path of ['../a','notes/../a','.cnote/data.json','notes/%2fsecret','notes\\a','other/a'])
    assert.throws(() => checkPluginPath(path,['notes/**']))
  checkPluginPath('notes',['notes/**']); checkPluginPath('notes/a.md',['notes/**'])
  assert.equal(compatibleVersion('0.2.3','^0.2.1'),true)
  assert.equal(compatibleVersion('0.3.0','^0.2.1'),false)
  assert.equal(compatibleVersion('2.0.0','^1.0.0'),false)
  validateContract({capabilities:['metadata.tags']})
  assert.throws(() => validateContract({capabilities:['unknown']}))
})

test('required dependencies start first, block disable, and reject cycles and versions before activation', async () => {
  const storage = {getItem:()=>null,setItem(){}}
  const app = new App(null,new TestOpfsVault())
  await app.start({workspace:new Workspace(storage)})
  const calls: string[] = []
  class Provider extends Plugin {
    static manifest = {id:'provider',name:'Provider',description:'',version:'1.0.0'}
    onload() { calls.push('provider'); this.registerApi({ready:true}); this.register(()=>calls.push('stop-provider')) }
  }
  class Consumer extends Plugin {
    static manifest = {id:'consumer',name:'Consumer',description:'',dependencies:{provider:'^1.0.0'},capabilities:['metadata.tags']}
    onload() { assert.ok(this.context.api.get('provider')); calls.push('consumer'); this.register(()=>calls.push('stop-consumer')) }
  }
  const manager = new PluginManager(app,storage,[Consumer,Provider])
  await manager.enable('consumer')
  assert.deepEqual(calls,['provider','consumer'])
  await assert.rejects(manager.disable('provider'),/依赖/)
  await manager.disposeAll()
  assert.deepEqual(calls,['provider','consumer','stop-consumer','stop-provider'])
  class Bad extends Plugin {
    static manifest = {id:'bad',name:'Bad',description:'',dependencies:{provider:'^2.0.0'}}
    onload() { throw new Error('must not activate') }
  }
  await assert.rejects(new PluginManager(app,storage,[Bad,Provider]).enable('bad'),/版本不兼容/)
  await assert.rejects(new PluginManager(app,storage,[Consumer]).enable('consumer'),/缺少插件依赖/)
  class Cycle extends Plugin {
    static manifest = {id:'cycle',name:'Cycle',description:'',dependencies:{cycle:'*'}}
    onload() { throw new Error('must not activate') }
  }
  await assert.rejects(new PluginManager(app,storage,[Cycle]).enable('cycle'),/循环依赖/)
  await app.close()
})
