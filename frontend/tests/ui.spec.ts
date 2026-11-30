import { expect, test, type Page, type Route } from '@playwright/test'

const job = {
  id: 'export-1',
  name: '自动化导出任务',
  type: 'export',
  state: 'succeeded',
  progress: 100,
  input: { asset_count: 3 },
  result: { size: 5242880 },
  created_at: new Date().toISOString(),
}

const tokens = {
  access_token: 'test-access',
  access_expires_at: '2099-01-01T00:00:00Z',
  user: { id: 'admin', username: 'admin', roles: ['admin'] },
}

test('品牌图标在页头、登录页和浏览器标签中保持一致', async ({ page }) => {
  await mockApi(page)
  await page.goto('/')
  const logo = page.locator('.brand img.brand-mark')
  await expect(logo).toBeVisible()
  await expect(page.locator('.login-brand img.brand-mark')).toHaveAttribute('src', await logo.getAttribute('src') || '')
  const iconPath = await page.locator('link[rel="icon"]').getAttribute('href')
  expect(iconPath?.split('?')[0]).toBe((await logo.getAttribute('src'))?.split('?')[0])
  const icon = await page.request.get(iconPath!)
  expect(icon.ok()).toBeTruthy()
  expect(icon.headers()['content-type']).toContain('image/svg+xml')
  await expect(logo).toHaveJSProperty('naturalWidth', 64)
  await page.locator('.login-brand').screenshot({ path: 'test-results/brand-preview.png' })
})

test('系统概览独立页面可加载、刷新并跳转', async ({ page }) => {
  let loads = 0
  await mockApi(page)
  await page.route('**/api/v1/system/overview', route => {
    loads++
    return json(route, { counts: { assets: 10, datasets: 2, relations: 3, running_jobs: 1, failed_jobs: 0 }, asset_types: { video: 2, image: 7, annotation: 1, model: 0 }, asset_storage_by_type: { video: { count: 2, size: 200 }, image: { count: 7, size: 700 }, annotation: { count: 1, size: 100 } }, recent_activity: [] })
  })
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await expect(page.locator('.sidebar .nav-label')).toHaveText(['概览', '资产管理', '系统管理'])
  await expect(page.locator('.sidebar nav .nav-label').first().locator('xpath=following-sibling::button[position()<=2]')).toHaveText(['◈系统概览', '▦项目概览'])
  await expect(page.locator('.overview-cards')).toContainText('10')
  await expect(page.locator('.overview-types > div > span')).toHaveText(['图片', '视频', '标注'])
  await expect(page.locator('.overview-pie')).toBeVisible()
  await expect(page.locator('.overview-pie-legend > div > span')).toHaveText(['图片', '视频', '标注'])
  await expect(page.locator('.overview-pie-legend > div > b')).toHaveText(['70.0%', '20.0%', '10.0%'])
  await page.getByRole('button', { name: '刷新' }).click()
  await expect.poll(() => loads).toBe(2)
  await page.getByRole('button', { name: '查看素材' }).click()
  await expect(page.getByRole('heading', { name: '素材库' })).toBeVisible()
})

test('系统概览近期操作的长文件名不挤出时间列', async ({ page }) => {
  const filename = '02_65_6501_0_9d3e261dc28a45fbaac98b1a624f4947_frame_000026.txt'
  await mockApi(page)
  await page.route('**/api/v1/system/overview', route => json(route, {
    counts: { assets: 1 }, asset_types: {}, recent_activity: [{
      id: 'activity-long-name', action: 'dataset.auto_split', object_type: 'asset',
      object_name: filename, created_at: '2026-11-02T00:10:45Z',
    }, { id:'activity-unknown',action:'future.unknown_action',object_type:'system',object_name:'未知操作',created_at:'2026-11-02T00:10:45Z' }],
  }))
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  const rows = page.locator('.overview-activity > div')
  const row = rows.first()
  await expect(row.locator('span')).toHaveText('自动分配图片分类')
  await expect(rows.nth(1).locator('span')).toHaveText('其他操作')
  const name = row.locator('b')
  await expect(name).toHaveAttribute('title', filename)
  await expect(row.locator('small')).toBeVisible()
  const desktop = await row.evaluate(element => {
    const label = element.querySelector('b')!
    const time = element.querySelector('small')!
    return {
      nameRight: label.getBoundingClientRect().right,
      timeLeft: time.getBoundingClientRect().left,
      rowRight: element.getBoundingClientRect().right,
      timeRight: time.getBoundingClientRect().right,
      truncated: label.scrollWidth > label.clientWidth,
    }
  })
  expect(desktop.truncated).toBe(true)
  expect(desktop.nameRight).toBeLessThan(desktop.timeLeft)
  expect(desktop.timeRight).toBeLessThanOrEqual(desktop.rowRight)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  const mobile = await row.evaluate(element => {
    const cells = [...element.children] as HTMLElement[]
    return cells.map(cell => ({ left:cell.getBoundingClientRect().left, right:cell.getBoundingClientRect().right, width:cell.clientWidth, scroll:cell.scrollWidth }))
  })
  expect(mobile[0].right).toBeLessThan(mobile[1].left)
  expect(mobile[1].right).toBeLessThan(mobile[2].left)
  expect(mobile[0].scroll).toBeGreaterThan(mobile[0].width)
  expect(mobile[2].scroll).toBeGreaterThan(mobile[2].width)
})

test('自动关联结果按数据集汇总标注变更并去重', async ({ page }) => {
  await mockApi(page)
  const ready = [
    { source:{id:'annotation-1',name:'a.txt'}, target:{id:'image-1',name:'a.jpg'}, dataset_effects:[{dataset_id:'dataset-1',dataset_name:'疲劳算法数据集',added:['annotation-1'],removed:[]}] },
    { source:{id:'annotation-2',name:'b.txt'}, target:{id:'image-2',name:'b.jpg'}, dataset_effects:[{dataset_id:'dataset-1',dataset_name:'疲劳算法数据集',added:['annotation-2'],removed:[]},{dataset_id:'dataset-2',dataset_name:'安全帽数据集',added:['annotation-2'],removed:[]}] },
    { source:{id:'annotation-3',name:'c.txt'}, target:{id:'image-3',name:'c.jpg'}, dataset_effects:[{dataset_id:'dataset-1',dataset_name:'疲劳算法数据集',added:['annotation-3'],removed:[]}] },
  ]
  let releasePreview!: () => void
  const pendingPreview = new Promise<void>(resolve => { releasePreview = resolve })
  let previewRequests = 0
  await page.route('**/api/v1/relations/annotation-match-preview', async route => {
    previewRequests++
    expect(route.request().postDataJSON()).toEqual({ diagnostic_limit:100, unlinked_only:true })
    await pendingPreview
    await json(route, {
      ready,
      unmatched_images:Array.from({length:100},(_,i)=>({id:`unmatched-${i}`,name:`unmatched-${i}.jpg`})),
      counts:{ready:3,existing:0,image_conflicts:0,annotation_conflicts:0,unmatched_images:8035,unmatched_annotations:0},
    })
  })
  await page.route('**/api/v1/relations/annotation-link-jobs', async route => {
    const body = route.request().postDataJSON()
    expect(body.submission_id).toMatch(/^[a-f0-9]{32}:0$/)
    expect(body.pairs).toEqual(ready.map(item => ({source_id:item.source.id,target_id:item.target.id})))
    await route.fulfill({status:202,contentType:'application/json',body:JSON.stringify({id:'link-job',state:'queued'})})
  })
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.locator('.sidebar nav').getByRole('button',{name:/关联关系/}).click()
  await page.getByRole('button',{name:'自动关联',exact:true}).click()
  await expect(page.getByRole('button',{name:'正在匹配…'})).toBeDisabled()
  const dialog = page.locator('.relation-preview-dialog')
  await expect(dialog.getByRole('status')).toHaveText('正在匹配未关联的标注…')
  await expect(dialog).toHaveCount(1)
  expect(previewRequests).toBe(1)
  releasePreview()
  await expect(dialog.getByRole('heading',{name:'自动关联结果'})).toBeVisible()
  await expect(dialog.locator('.preview-summary')).toContainText('8035')
  await expect(dialog.locator('.preview-groups p')).toHaveCount(103)
  await expect(dialog.locator('.relation-dataset-effects p')).toHaveText([
    '疲劳算法数据集：加入 3 项，移出 0 项',
    '安全帽数据集：加入 1 项，移出 0 项',
  ])
  await dialog.getByRole('button',{name:'确认关联 3 组'}).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText(/正在后台关联标注/)).toBeVisible()
})

test('侧栏存储空间只在获取到有效容量时展示', async ({ page }) => {
  await mockApi(page)
  let available = false
  await page.route('**/api/v1/assets/stats', route => json(route, {
    total:0, untagged:0, by_type:{},
    storage: available ? {total:1000, used:250, free:750} : {total:0, used:0, free:0},
  }))
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  const firstStats = page.waitForResponse('**/api/v1/assets/stats')
  await page.goto('/')
  await firstStats
  await expect(page.locator('.sidebar .storage')).toHaveCount(0)
  available = true
  await page.locator('.sidebar nav').getByRole('button', {name:/素材库/}).click()
  await expect(page.locator('.sidebar .storage')).toContainText('剩余 75%')
})

test('项目概览可多选项目、展示数据集与模型', async ({ page }) => {
  await mockApi(page)
  const queried: string[][] = []
  await page.route(/\/api\/v1\/projects\/overview(?:\?.*)?$/, route => {
    const requested = new URL(route.request().url()).searchParams.getAll('projects')
    queried.push(requested)
    const names = requested.length ? requested : ['烟火检测', '安全帽']
    return json(route, {
      available_projects: ['烟火检测', '安全帽'], selected_projects: names,
      summary: { project_count: names.length, dataset_count: 1, model_count: 1, file_count: 1 },
      projects: names.map(name => ({
        name, dataset_count: 1,
        dataset_counts: { image: 2, video: 0, annotation: 2, archive: 0, other: 0 }, datasets: [{ id: 'dataset-1', name: '烟火训练集', current_version: 'v1', counts: { image: 2, video: 0, annotation: 2, archive: 0, other: 0 } }],
        model_count: 1, models: [{ id: 'model-1', name: 'fire.pt', remark: '基线模型', sources: ['数据集关联', '项目标签'], versions: ['烟火训练集 · v1'], configured_parameters: [{ id: 'accuracy', name: '准确率', category: '图像分类', value: '0.98' }] }],
        file_count: 1, file_counts: { image: 1, video: 0, annotation: 0, archive: 0, other: 0 },
        files: [{ id: 'file-1', name: 'sample.jpg', type: 'image', size: 1024, tags: { algorithm: ['烟火识别'] } }], files_truncated: false,
      })),
    })
  })
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.getByRole('button', { name: /项目概览/ }).click()
  await expect(page.getByRole('heading', { name: '项目概览' })).toBeVisible()
  await expect(page.locator('.project-section')).toHaveCount(2)
  const statsBox = await page.locator('.project-stat-grid').boundingBox()
  const sectionBox = await page.locator('.project-section').first().boundingBox()
  expect(statsBox && sectionBox && sectionBox.y - (statsBox.y + statsBox.height)).toBeGreaterThanOrEqual(20)
  await expect(page.locator('.project-stat-grid')).toContainText('1')
  await expect(page.locator('.project-stat-grid article')).toHaveCount(3)
  await expect(page.locator('.project-stat-grid')).not.toContainText('其他文件')
  await expect(page.locator('.project-model-card').first()).not.toContainText('待接入 MLflow')
  await expect(page.locator('.project-model-card').first().locator('.project-model-parameters')).toHaveText('准确率：0.98')
  await expect(page.getByText('跨项目重复关联的对象在顶部总数中只计算一次')).toHaveCount(0)
  await expect(page.locator('.project-dataset-table').first()).toContainText('烟火训练集')
  await expect(page.locator('.project-dataset-row.total').first()).toContainText('合计')
  await page.locator('.project-picker-trigger').click()
  await page.getByRole('group', { name: '项目筛选' }).getByLabel('安全帽').uncheck()
  await expect(page.locator('.project-section')).toHaveCount(1)
  await expect(page.locator('.project-picker-trigger')).toContainText('所属项目：烟火检测')
  expect(queried.at(-1)).toEqual(['烟火检测'])
  await expect(page.locator('.project-file-table')).toHaveCount(0)
  await expect(page.locator('.project-section-head')).not.toContainText('项文件')
})

test('参数管理分组展示预置指标并可维护自定义指标', async ({ page }) => {
  await mockApi(page)
  let categoryNames = ['图像分类', '目标检测', '语义分割', '实例分割', 'OCR', '姿态和关键点']
  await page.route(/\/api\/v1\/metric-categories(?:\?.*)?$/, route => {
    if (route.request().method() === 'POST') {
      const name = route.request().postDataJSON().name
      categoryNames = [...categoryNames, name]
      return json(route, {id:`category-${name}`, name, built_in:false}, 201)
    }
    return json(route, {items:categoryNames.map(name => ({id:name==='语音识别'?'category-音频识别':`category-${name}`, name, built_in:!['音频识别','语音识别'].includes(name)}))})
  })
  await page.route(/\/api\/v1\/metric-categories\/[^/?]+$/, route => {
    if (route.request().method() === 'PATCH') {
      const name = route.request().postDataJSON().name
      categoryNames = categoryNames.map(value => value === '音频识别' ? name : value)
      items = items.map(item => item.category === '音频识别' ? {...item, category:name} : item)
      return json(route, {id:`category-音频识别`, name, built_in:false})
    }
    if (route.request().method() !== 'DELETE') return json(route, {}, 405)
    categoryNames = categoryNames.filter(name => name !== '语音识别')
    return route.fulfill({status:204})
  })
  let items = [
    { id:'metric-accuracy', name:'准确率 (Accuracy)', category:'图像分类', description:'分类正确的样本比例', built_in:true },
    { id:'metric-map', name:'mAP (mean Average Precision)', category:'目标检测', description:'各类别平均精度的均值', built_in:true },
    { id:'metric-pixel_accuracy', name:'Pixel Accuracy', category:'语义分割', description:'正确分类的像素比例', built_in:true },
    { id:'metric-miou', name:'Mean Intersection over Union (mIoU)', category:'语义分割', description:'所有类别交并比的平均值', built_in:true },
    { id:'metric-dice', name:'Dice Coefficient', category:'语义分割', description:'衡量预测与真实标签的重合程度', built_in:true },
    { id:'metric-instance_map', name:'mAP (mean Average Precision)', category:'实例分割', description:'针对实例级别的预测', built_in:true },
    { id:'metric-instance_iou', name:'IoU (Intersection over Union)', category:'实例分割', description:'实例级别的交并比', built_in:true },
    { id:'metric-cer', name:'CER (Character Error Rate)', category:'OCR', description:'字符错误率', built_in:true },
    { id:'metric-wer', name:'WER (Word Error Rate)', category:'OCR', description:'单词错误率', built_in:true },
    { id:'metric-pck', name:'PCK (Percentage of Correct Keypoints)', category:'姿态和关键点', description:'关键点正确率', built_in:true },
    { id:'metric-oks', name:'OKS (Object Keypoint Similarity)', category:'姿态和关键点', description:'对象关键点相似度', built_in:true },
  ]
  const writes: Array<{method:string;body?:unknown}> = []
  await page.route(/\/api\/v1\/metric-definitions\/[^/?]+\/usage$/, route => json(route, {metric_id:'metric-custom',model_count:0}))
  await page.route(/\/api\/v1\/metric-definitions(?:\/[^/?]+)?(?:\?.*)?$/, route => {
    const request = route.request()
    const method = request.method()
    if (method === 'GET') return json(route, { items })
    const body = method === 'DELETE' ? undefined : request.postDataJSON()
    writes.push({method, body})
    if (method === 'POST') {
      const item = {id:'metric-custom', ...body, built_in:false}
      items = [...items, item]
      return json(route, item, 201)
    }
    if (method === 'PATCH') {
      items = items.map(item => item.id === 'metric-custom' ? {...item, ...body} : item)
      return json(route, items.find(item => item.id === 'metric-custom'))
    }
    items = items.filter(item => item.id !== 'metric-custom')
    return route.fulfill({status:204})
  })
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.locator('.sidebar nav').getByRole('button', {name:/参数管理/}).click()
  await expect(page.getByRole('heading', {name:'参数管理'})).toBeVisible()
  await expect(page.getByText('此处管理指标定义，不展示或计算模型实测值。')).toHaveCount(0)
  await page.getByRole('button', {name:'分类编辑'}).click()
  const categoryDialog = page.getByRole('dialog', {name:'分类编辑'})
  await expect(categoryDialog.locator('.category-editor-row')).toHaveCount(6)
  await expect(categoryDialog.locator('.category-editor-row').first().getByRole('button', {name:'编辑'})).toHaveCount(0)
  await categoryDialog.getByRole('button', {name:'新增分类'}).click()
  expect(await categoryDialog.getByRole('textbox', {name:'新增分类'}).evaluate(field => getComputedStyle(field).fontSize)).toBe('14px')
  await categoryDialog.getByRole('textbox', {name:'新增分类'}).fill('音频识别')
  await categoryDialog.getByRole('button', {name:'确认新增'}).click()
  await expect(categoryDialog.locator('.category-editor-row')).toHaveCount(7)
  await categoryDialog.locator('.category-editor-row').last().getByRole('button', {name:'编辑'}).click()
  await categoryDialog.getByRole('textbox', {name:'编辑分类'}).fill('语音识别')
  await categoryDialog.getByRole('button', {name:'保存修改'}).click()
  await expect(categoryDialog.locator('.category-editor-row').last()).toContainText('语音识别')
  await categoryDialog.getByRole('button', {name:'关闭', exact:true}).click()
  await expect(page.getByRole('heading', {name:'语音识别'})).toBeVisible()
  await expect(page.locator('.metric-group').last()).toContainText('暂无指标')
  await expect(page.locator('.metric-group').first().getByRole('button', {name:'删除'})).toHaveCount(0)
  await page.getByRole('button', {name:'新增指标'}).click()
  expect(await page.getByRole('dialog', {name:'新增指标'}).locator('input, select, textarea, option').evaluateAll(fields => [...new Set(fields.map(field => getComputedStyle(field).fontSize))])).toEqual(['14px'])
  await expect(page.getByRole('dialog', {name:'新增指标'}).getByRole('combobox', {name:'分类'})).toHaveValue('图像分类')
  await expect(page.getByRole('dialog', {name:'新增指标'}).getByRole('option', {name:'语音识别'})).toHaveCount(1)
  await page.getByRole('dialog', {name:'新增指标'}).getByRole('button', {name:'取消'}).click()
  await expect(page.locator('.metric-group')).toHaveCount(7)
  await expect(page.locator('.metric-group').first()).toContainText('1 项指标')
  await expect(page.locator('.metric-group').first()).toContainText('准确率 (Accuracy)')
  const detectionGroup = page.locator('.metric-group').filter({has:page.getByRole('heading', {name:'目标检测'})})
  await expect(detectionGroup).toContainText('mAP (mean Average Precision)')
  const detectionToggle = detectionGroup.getByRole('button', {name:'目标检测'})
  await expect(detectionToggle).toHaveAttribute('aria-expanded', 'true')
  await detectionToggle.click()
  await expect(detectionToggle).toHaveAttribute('aria-expanded', 'false')
  await expect(detectionGroup.getByText('mAP (mean Average Precision)')).toHaveCount(0)
  await expect(page.locator('.metric-group').first()).toContainText('准确率 (Accuracy)')
  await detectionToggle.click()
  await expect(detectionToggle).toHaveAttribute('aria-expanded', 'true')
  await expect(detectionGroup).toContainText('mAP (mean Average Precision)')
  await expect(page.locator('.metric-group').filter({has:page.getByRole('heading', {name:'语义分割'})})).toContainText('3 项指标')
  await expect(page.locator('.metric-group').filter({has:page.getByRole('heading', {name:'实例分割'})})).toContainText('2 项指标')
  await expect(page.locator('.metric-group').filter({has:page.getByRole('heading', {name:'OCR'})})).toContainText('CER (Character Error Rate)')
  await expect(page.locator('.metric-group').filter({has:page.getByRole('heading', {name:'姿态和关键点'})})).toContainText('OKS (Object Keypoint Similarity)')
  await expect(page.locator('.metric-row').filter({hasText:'准确率 (Accuracy)'}).getByRole('button', {name:'删除'})).toHaveCount(0)

  await page.getByRole('button', {name:'新增指标'}).click()
  const dialog = page.getByRole('dialog', {name:'新增指标'})
  await dialog.getByRole('textbox', {name:'指标名称'}).fill('自定义指标')
  await dialog.getByRole('combobox', {name:'分类'}).selectOption('语音识别')
  await dialog.getByRole('textbox', {name:'描述'}).fill('自定义说明')
  await dialog.getByRole('button', {name:'保存'}).click()
  await expect(page.locator('.metric-group').last()).toContainText('1 项指标')
  await page.getByRole('button', {name:'分类编辑'}).click()
  await expect(page.getByRole('dialog', {name:'分类编辑'}).locator('.category-editor-row').last().getByRole('button', {name:'删除'})).toBeDisabled()
  await page.getByRole('dialog', {name:'分类编辑'}).getByRole('button', {name:'关闭', exact:true}).click()
  const custom = page.locator('.metric-row').filter({hasText:'自定义指标'})
  await custom.getByRole('button', {name:'编辑'}).click()
  await page.getByRole('dialog', {name:'编辑指标'}).getByRole('textbox', {name:'描述'}).fill('更新说明')
  await page.getByRole('dialog', {name:'编辑指标'}).getByRole('button', {name:'保存'}).click()
  await expect.poll(() => writes.length).toBe(2)
  await expect(custom).toContainText('更新说明')
  await custom.getByRole('button', {name:'删除'}).click()
  await expect(page.getByRole('dialog', {name:'删除指标参数'}).getByRole('button', {name:'确认删除'})).toHaveClass(/confirm-delete/)
  await page.getByRole('dialog', {name:'删除指标参数'}).getByRole('button', {name:'确认删除'}).click()
  await expect(custom).toHaveCount(0)
  await page.getByRole('button', {name:'分类编辑'}).click()
  await page.getByRole('dialog', {name:'分类编辑'}).locator('.category-editor-row').last().getByRole('button', {name:'删除'}).click()
  await page.getByRole('dialog', {name:'删除指标分类'}).getByRole('button', {name:'确认删除'}).click()
  await expect(page.getByRole('heading', {name:'语音识别'})).toHaveCount(0)
  await expect(page.locator('.metric-group')).toHaveCount(6)
  expect(writes).toEqual([
    {method:'POST', body:{name:'自定义指标', category:'语音识别', description:'自定义说明'}},
    {method:'PATCH', body:{name:'自定义指标', category:'语音识别', description:'更新说明'}},
    {method:'DELETE', body:undefined},
  ])
})

test('指标分类可上移下移置顶并刷新后保持顺序', async ({ page }) => {
  await mockApi(page)
  let names = ['图像分类', '目标检测', 'OCR']
  await page.route(/\/api\/v1\/metric-categories(?:\?.*)?$/, route => json(route, {
    items:names.map(name => ({id:`category-${name}`, name, built_in:true})),
  }))
  await page.route(/\/api\/v1\/metric-categories\/[^/?]+\/move$/, route => {
    const id = decodeURIComponent(route.request().url().split('/').at(-2) || '').replace('category-', '')
    const {direction} = route.request().postDataJSON()
    const current = names.indexOf(id)
    const target = direction === 'top' ? 0 : current + (direction === 'up' ? -1 : 1)
    names.splice(current, 1)
    names.splice(target, 0, id)
    return json(route, {items:names.map(name => ({id:`category-${name}`, name, built_in:true}))})
  })
  await page.route(/\/api\/v1\/metric-definitions(?:\?.*)?$/, route => json(route, {
    items:names.map(name => ({id:`metric-${name}`,name:`${name}指标`,category:name,description:'说明',built_in:true})),
  }))
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.locator('.sidebar nav').getByRole('button', {name:/参数管理/}).click()
  await page.getByRole('button', {name:'分类编辑'}).click()
  const dialog = page.getByRole('dialog', {name:'分类编辑'})
  await expect(dialog.getByRole('button', {name:'将图像分类上移'})).toBeDisabled()
  await dialog.getByRole('button', {name:'将OCR上移'}).click()
  await expect(dialog.locator('.category-editor-row').nth(1)).toContainText('OCR')
  await dialog.getByRole('button', {name:'将OCR下移'}).click()
  await dialog.getByRole('button', {name:'将OCR置顶'}).click()
  await expect(dialog.locator('.category-editor-row').first()).toContainText('OCR')
  await dialog.getByRole('button', {name:'关闭', exact:true}).click()
  await expect(page.locator('.metric-group').first()).toContainText('OCR指标')
  await page.reload()
  await page.locator('.sidebar nav').getByRole('button', {name:/参数管理/}).click()
  await expect(page.locator('.metric-group').first()).toContainText('OCR指标')
})

test('仅有参数菜单权限的用户只能查看指标', async ({ page }) => {
  const readOnlyTokens = {
    ...tokens,
    user: { id:'reader', username:'reader', roles:['custom'], menu_permissions:['parameters'], action_permissions:[] },
  }
  await mockApi(page, [], 0, readOnlyTokens)
  await page.route(/\/api\/v1\/metric-definitions(?:\?.*)?$/, route => json(route, {
    items:[{id:'metric-accuracy', name:'准确率 (Accuracy)', category:'图像分类', description:'分类正确的样本比例', built_in:true}],
  }))
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), readOnlyTokens)
  await page.goto('/')
  await expect(page.getByRole('heading', {name:'参数管理'})).toBeVisible()
  await expect(page.locator('.metric-group').first()).toContainText('准确率 (Accuracy)')
  await expect(page.getByRole('button', {name:'新增指标'})).toHaveCount(0)
  await expect(page.locator('.metric-actions')).toHaveCount(0)
})

test('项目概览在空项目和手机宽度下可用', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await mockApi(page)
  await page.route(/\/api\/v1\/projects\/overview(?:\?.*)?$/, route => json(route, {
    available_projects: [], selected_projects: [],
    summary: { project_count: 0, dataset_count: 0, model_count: 0, file_count: 0 },
    projects: [],
  }))
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.getByRole('button', { name: /项目概览/ }).click()
  await expect(page.getByText('请先在标签管理的“项目”字段中添加项目值。')).toBeVisible()
  await expect(page.locator('.project-stat-grid article')).toHaveCount(3)
  await expect.poll(() => page.locator('.sidebar nav').evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true)
})

test('项目概览隐藏无数据集与模型的项目和空模块', async ({ page }) => {
  await mockApi(page)
  const counts = { image: 0, video: 0, annotation: 0, archive: 0, other: 0 }
  await page.route(/\/api\/v1\/projects\/overview(?:\?.*)?$/, route => json(route, {
    available_projects: ['空项目', '仅有模型'], selected_projects: ['空项目', '仅有模型'],
    summary: { project_count: 2, dataset_count: 0, model_count: 1, file_count: 0 },
    projects: [
      { name: '空项目', dataset_count: 0, dataset_counts: counts, datasets: [], model_count: 0, models: [], file_count: 1, file_counts: counts, files: [{id:'file-only',name:'仅文件.jpg',type:'image'}], files_truncated: false },
      { name: '仅有模型', dataset_count: 0, dataset_counts: counts, datasets: [], model_count: 1, models: [{ id: 'model-1', name: 'model.pt', remark: '', sources: ['项目标签'], versions: [] }], file_count: 0, file_counts: counts, files: [], files_truncated: false },
    ],
  }))
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.getByRole('button', { name: /项目概览/ }).click()
  await expect(page.locator('.project-section')).toHaveCount(1)
  await expect(page.locator('.project-section')).toContainText('仅有模型')
  await expect(page.locator('.project-module')).toHaveCount(1)
  await expect(page.getByRole('heading', { name: '模型情况' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '数据集情况' })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: '其他文件' })).toHaveCount(0)
})

test('项目概览进入数据集详情后返回会加载数据集列表', async ({ page }) => {
  await mockApi(page)
  let listLoads = 0
  const dataset = { id: 'dataset-1', name: '烟火训练集', remark: '', status: '待整理', projects: ['烟火检测'], member_count: 0, counts: {} }
  await page.route(/\/api\/v1\/projects\/overview(?:\?.*)?$/, route => json(route, {
    available_projects: ['烟火检测'], selected_projects: ['烟火检测'],
    summary: { project_count: 1, dataset_count: 1, model_count: 0, file_count: 0 },
    projects: [{ name: '烟火检测', dataset_count: 1, dataset_counts: { image: 0, video: 0, annotation: 0, archive: 0, other: 0 }, datasets: [{ id: dataset.id, name: dataset.name, counts: { image: 0, video: 0, annotation: 0, archive: 0, other: 0 } }], model_count: 0, models: [], file_count: 0, file_counts: {}, files: [], files_truncated: false }],
  }))
  await page.route(/\/api\/v1\/datasets(?:\/.*)?(?:\?.*)?$/, route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/creators')) return json(route, { items: [] })
    if (path.endsWith('/members') || path.endsWith('/versions') || path.endsWith('/models') || path.endsWith('/tag-distribution')) return json(route, { items: [], total: 0 })
    if (path.endsWith('/datasets')) { listLoads++; return json(route, { items: [dataset], total: 1 }) }
    return json(route, dataset)
  })
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.getByRole('button', { name: /项目概览/ }).click()
  await page.locator('.project-dataset-row').filter({ hasText: dataset.name }).click()
  await expect(page.locator('.dataset-detail-head')).toContainText(dataset.name)
  await expect(page.locator('.dataset-tabs button.active')).toHaveText('概览')
  await expect(page.locator('.dataset-overview')).toBeVisible()
  await page.getByRole('button', { name: /返回数据集/ }).click()
  await expect(page.locator('.dataset-table')).toContainText(dataset.name)
  expect(listLoads).toBe(1)
  await page.locator('.sidebar nav').getByRole('button', { name: /系统概览/ }).click()
  await page.getByRole('button', { name: '查看数据集' }).click()
  await expect(page.locator('.dataset-table')).toContainText(dataset.name)
  await expect(page.locator('.dataset-detail-head')).toHaveCount(0)
  expect(listLoads).toBe(2)
  await page.locator('.dataset-table').getByRole('button', { name: /烟火训练集/ }).click()
  await expect(page.locator('.dataset-detail-head')).toContainText(dataset.name)
  await page.locator('.sidebar nav').getByRole('button', { name: /数据集/ }).click()
  await expect(page.locator('.dataset-table')).toContainText(dataset.name)
  await expect(page.locator('.dataset-detail-head')).toHaveCount(0)
  expect(listLoads).toBe(3)
})

test('数据集标签分布可按已有标签名称查看数量和饼图占比', async ({ page }) => {
  await mockApi(page)
  const dataset = { id: 'dataset-tags', name: '标签统计数据集', remark: '', status: '待整理', projects: ['烟火检测'], member_count: 4, counts: { image: 4 } }
  await page.route('**/api/v1/tag-definitions', route => json(route, { items: [
    { key: 'scene', name: '场景', values: ['室内', '室外'], color: '#2fa783' },
    { key: 'source', name: '数据来源', values: ['室内'], color: '#64748b' },
    { key: 'unused', name: '尚未使用', values: ['其他'], color: '#64748b' },
  ] }))
  await page.route(/\/api\/v1\/datasets(?:\/.*)?(?:\?.*)?$/, route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/creators')) return json(route, { items: [] })
    if (path.endsWith('/tag-distribution')) return json(route, { items: [['室内', 4], ['室外', 2]], groups: [
      { key: 'scene', items: [['室内', 3], ['室外', 2]] },
      { key: 'source', items: [['室内', 1]] },
    ] })
    if (path.endsWith('/members') || path.endsWith('/versions') || path.endsWith('/models')) return json(route, { items: [], total: 0 })
    if (path.endsWith('/datasets')) return json(route, { items: [dataset], total: 1 })
    return json(route, dataset)
  })
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.locator('.sidebar nav').getByRole('button', { name: /数据集/ }).click()
  await page.locator('.dataset-table').getByRole('button', { name: /标签统计数据集/ }).click()
  const panel = page.locator('.dataset-tag-distribution')
  const select = panel.getByRole('combobox', { name: '标签分布统计方式' })
  await expect(select).toHaveValue('')
  await expect(panel.locator('.tag-cloud')).toContainText('室内 4')
  await expect(select.locator('option')).toHaveText(['默认', '场景', '数据来源'])
  await select.selectOption('scene')
  await expect(panel.locator('.split-pie')).toBeVisible()
  await expect(panel.locator('.dataset-tag-pie-legend > div')).toHaveCount(2)
  await expect(panel.locator('.dataset-tag-pie-legend > div').first()).toContainText('室内')
  await expect(panel.locator('.dataset-tag-pie-legend > div').first()).toContainText('3 项')
  await expect(panel.locator('.dataset-tag-pie-legend > div').first()).toContainText('60.0%')
  await select.selectOption('source')
  await expect(panel.locator('.dataset-tag-pie-legend > div')).toHaveCount(1)
  await expect(panel.locator('.dataset-tag-pie-legend')).toContainText('100.0%')
  await select.selectOption('')
  await expect(panel.locator('.tag-cloud')).toContainText('室内 4')
})

test('数据集发布前展示质量提醒并要求确认', async ({ page }) => {
  await mockApi(page)
  const dataset = { id: 'dataset-1', name: '烟火训练集', remark: '', status: '待整理', projects: ['烟火检测'], member_count: 1, counts: { image: 1 } }
  const published: unknown[] = []
  await page.route(/\/api\/v1\/datasets(?:\/.*)?(?:\?.*)?$/, route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/creators')) return json(route, { items: [] })
    if (path.endsWith('/publication-quality')) return json(route, { token: 'a'.repeat(64), member_count: 1, counts: { image: 1 }, blockers: [], warnings: ['unlabeled_images'], issues: { invalid_assets: [], unlabeled_images: [{ id: 'image-1', name: 'one.jpg' }], duplicate_assets: [] }, missing_hash_count: 0 })
    if (path.endsWith('/versions') && route.request().method() === 'POST') { published.push(route.request().postDataJSON()); return json(route, { id: 'version-1', version: 'v1' }) }
    if (path.endsWith('/versions') || path.endsWith('/members') || path.endsWith('/models') || path.endsWith('/tag-distribution')) return json(route, { items: [], total: 0 })
    if (path.endsWith('/datasets')) return json(route, { items: [dataset], total: 1 })
    return json(route, dataset)
  })
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.locator('.sidebar nav').getByRole('button', { name: /数据集/ }).click()
  await page.locator('.dataset-table').getByRole('button', { name: /烟火训练集/ }).click()
  await page.getByRole('button', { name: '版本记录' }).click()
  await page.getByRole('button', { name: /发布新版本/ }).click()
  await expect(page.locator('.publish-quality')).toContainText('1 张图片未关联有效标注')
  await expect(page.getByRole('button', { name: '确认发布' })).toBeDisabled()
  await page.getByLabel('已了解上述风险，继续发布').check()
  await page.getByPlaceholder('例如 v1.1').fill('中文版本')
  await page.getByRole('button', { name: '确认发布' }).click()
  expect(published).toHaveLength(0)
  await page.getByPlaceholder('例如 v1.1').fill('v1')
  await page.getByRole('button', { name: '确认发布' }).click()
  await expect.poll(() => published.length).toBe(1)
  expect(published[0]).toMatchObject({ quality_token: 'a'.repeat(64), acknowledge_warnings: true })
})

test('数据集图片可批量设置用途、自动分配并选择导出类型', async ({ page }) => {
  await mockApi(page)
  const dataset = { id:'dataset-1', name:'烟火训练集', status:'待整理', projects:['烟火检测'], member_count:2, counts:{image:2}, current_version:'v2' }
  const splits:Record<string,string> = {a:'unassigned',b:'unassigned'}
  const exports:unknown[] = []
  const previewRatios:unknown[] = []
  await page.route(/\/api\/v1\/datasets(?:\/.*)?(?:\?.*)?$/, route => {
    const url = new URL(route.request().url())
    const path = url.pathname
    if (path.endsWith('/creators')) return json(route,{items:[]})
    if (path.endsWith('/split-stats')) return json(route,{image_count:2,counts:{train:Object.values(splits).filter(x=>x==='train').length,val:0,test:Object.values(splits).filter(x=>x==='test').length,unassigned:Object.values(splits).filter(x=>x==='unassigned').length}})
    if (path.endsWith('/members/split')) { const body=route.request().postDataJSON();body.asset_ids.forEach((id:string)=>splits[id]=body.split);return json(route,{updated:body.asset_ids.length,split:body.split}) }
    if (path.endsWith('/auto-split/preview')) { previewRatios.push(route.request().postDataJSON());return json(route,{token:'a'.repeat(64),unassigned_count:1,allocated_count:1,counts:{train:0,val:0,test:1},skipped:[{asset_ids:['a'],reason:'existing_split_conflict',assets:[{id:'a',name:'one-very-long-image-filename.jpg',split:'train'},{id:'b',name:'two.jpg',split:'test'}]}]}) }
    if (path.endsWith('/auto-split')) { splits.b='test';return json(route,{allocated_count:1,counts:{train:0,val:0,test:1},skipped:[]}) }
    if (path.endsWith('/export')) {exports.push(route.request().postDataJSON());return json(route,{id:'job-1'})}
    if (path.endsWith('/members')) {const selected=url.searchParams.getAll('split');const items=[{id:'a',name:'one-very-long-image-filename.jpg',type:'image',size:10,dataset_split:splits.a,has_annotation:true},{id:'b',name:'two.jpg',type:'image',size:10,dataset_split:splits.b,has_annotation:false}].filter(item=>!selected.length||selected.includes(item.dataset_split));return json(route,{items,total:items.length})}
    if (path.endsWith('/versions')||path.endsWith('/models')||path.endsWith('/tag-distribution')) return json(route,{items:[],total:0})
    if (path.endsWith('/datasets')) return json(route,{items:[dataset],total:1})
    return json(route,dataset)
  })
  await page.addInitScript(value=>localStorage.setItem('cv-archive-session',JSON.stringify(value)),tokens)
  await page.goto('/')
  await page.locator('.sidebar nav').getByRole('button',{name:/数据集/}).click()
  await page.locator('.dataset-table').getByRole('button',{name:/烟火训练集/}).click()
  await expect(page.locator('.dataset-overview .type-bars > div')).toHaveCount(1)
  await expect(page.locator('.dataset-overview .type-bars')).toContainText('图片')
  await expect(page.locator('.dataset-split-chart .split-pie')).toBeVisible()
  await expect(page.locator('.dataset-split-chart')).toContainText('素材分类')
  await expect(page.locator('.dataset-split-chart')).toContainText('未划分')
  await expect(page.locator('.dataset-split-chart')).toContainText('2 张')
  await expect(page.locator('.dataset-overview').getByRole('heading',{name:'最近修改'})).toHaveCount(0)
  await page.getByRole('button',{name:'版本对比'}).click()
  const comparisonPadding = await page.locator('.compare-selectors select').evaluateAll(items => items.map(item => parseFloat(getComputedStyle(item).paddingLeft)))
  expect(comparisonPadding).toHaveLength(2)
  expect(comparisonPadding.every(value=>value>=11)).toBe(true)
  await page.getByRole('button',{name:'关闭'}).click()
  await page.getByRole('button',{name:'数据管理'}).click()
  const visibleSelectPadding = await page.locator('select:visible').evaluateAll(items => items.map(item => parseFloat(getComputedStyle(item).paddingLeft)))
  expect(visibleSelectPadding.every(value=>value>=11)).toBe(true)
  const firstCard = page.locator('.member-grid article').first()
  await expect(firstCard.locator('small')).toHaveText('图片 · 10 B')
  await expect(firstCard.locator('.member-card-badge-row')).toHaveCount(2)
  await expect(firstCard.locator('.member-card-badge-row').first()).toHaveText('未划分')
  await expect(firstCard.locator('.member-card-badge-row').last()).toHaveText('已关联标注')
  const badgeSizes=await firstCard.locator('.member-card-badge-row em').evaluateAll(items=>items.map(item=>getComputedStyle(item).fontSize))
  expect(badgeSizes).toEqual(['11px','11px'])
  await expect(page.getByLabel('图片用途筛选')).toHaveCount(0)
  await expect(page.locator('.split-filter-reset')).toHaveCount(0)
  await firstCard.locator('.member-preview').click()
  await expect(firstCard).toHaveAttribute('aria-checked','true')
  const titleGap = await firstCard.evaluate(card => {
    const title = card.querySelector('div:last-child > b') as HTMLElement
    const box = card.querySelector('.member-select') as HTMLElement
    return box.getBoundingClientRect().left - (title.getBoundingClientRect().right - parseFloat(getComputedStyle(title).paddingRight))
  })
  expect(titleGap).toBeGreaterThanOrEqual(2)
  expect(titleGap).toBeLessThanOrEqual(8)
  await expect(page.locator('.batch-split')).toContainText('批量设置图片分类')
  await page.getByRole('button',{name:'应用分类'}).click()
  await expect(page.locator('.member-grid')).toContainText('训练集')
  await expect(page.locator('.member-grid .split-train')).toHaveCount(1)
  await page.getByRole('button',{name:'自动分配类型'}).click()
  const dialog = page.getByRole('dialog',{name:'自动分配类型'})
  await expect(dialog.getByRole('button',{name:'预览分配'})).toHaveCount(0)
  const previewGap = await dialog.locator('.auto-split-ratios').evaluate(element=>parseFloat(getComputedStyle(element).marginBottom))
  expect(previewGap).toBeGreaterThanOrEqual(12)
  await expect(dialog.locator('input[type="number"]')).toHaveCount(3)
  const spinnerStyle = await dialog.locator('input[type="number"]').first().evaluate(input => getComputedStyle(input).appearance)
  expect(spinnerStyle).toBe('textfield')
  await expect(page.locator('.auto-split-preview')).toContainText('待分配 1 张')
  await dialog.locator('input[type="number"]').first().fill('6')
  await expect.poll(()=>previewRatios.length).toBe(2)
  expect(previewRatios[1]).toMatchObject({train:6,val:1,test:1})
  await expect(page.locator('.auto-split-preview')).toContainText('待分配 1 张')
  await page.getByRole('button',{name:'确认分配'}).click()
  await expect(page.locator('.split-summary')).toContainText('测试集 1项（50%）')
  await page.getByRole('button',{name:'概览',exact:true}).click()
  await expect(page.locator('.split-pie-legend')).toContainText('训练集')
  await expect(page.locator('.split-pie-legend')).toContainText('测试集')
  await expect(page.locator('.split-pie-legend')).toContainText('50.0%')
  await page.getByRole('button',{name:'数据管理'}).click()
  await expect(page.locator('.member-grid .split-test')).toHaveCount(1)
  const trainColor = await page.locator('.member-grid .split-train').evaluate(element => getComputedStyle(element).color)
  const testColor = await page.locator('.member-grid .split-test').evaluate(element => getComputedStyle(element).color)
  expect(trainColor).not.toBe(testColor)
  await page.locator('.split-filter-chip.split-test').click()
  await expect(page.locator('.member-grid article')).toHaveCount(1)
  await expect(page.locator('.split-filter-chip.split-test')).toHaveAttribute('aria-pressed','true')
  await expect(page.locator('.split-filter-chip.split-test .split-check')).toHaveText('✓')
  await page.locator('.split-filter-chip.split-train').click()
  await expect(page.locator('.member-grid article')).toHaveCount(2)
  await expect(page.locator('.split-selected-total')).toHaveCount(0)
  await expect(page.locator('.split-filter-chip.split-train')).toHaveAttribute('aria-pressed','true')
  const lastChip = await page.locator('.split-filter-chip.split-unassigned').boundingBox()
  const resetChip = await page.locator('.split-filter-reset').boundingBox()
  expect(lastChip && resetChip && resetChip.x - (lastChip.x + lastChip.width)).toBeLessThan(260)
  await page.locator('.skin-picker select').selectOption('command')
  const darkChip = await page.locator('.split-filter-chip.split-train').evaluate(element => ({background:getComputedStyle(element).backgroundColor,color:getComputedStyle(element).color}))
  expect(darkChip.background).not.toBe('rgb(232, 240, 255)')
  expect(darkChip.color).not.toBe(darkChip.background)
  await page.locator('.split-filter-reset').click()
  await expect(page.locator('.member-grid article')).toHaveCount(2)
  await expect(page.locator('.split-filter-reset')).toHaveCount(0)
  await expect(page.locator('.dataset-detail-actions').getByRole('button',{name:'导出'})).toHaveCount(0)
  await page.locator('.member-toolbar').getByRole('button',{name:'导出'}).click()
  await expect(page.getByRole('dialog',{name:'导出数据集'}).getByRole('radio',{name:/导出当前/})).toHaveCount(0)
  await expect(page.getByRole('dialog',{name:'导出数据集'})).not.toContainText('当前数据集全部成员')
  await expect(page.getByRole('dialog',{name:'导出数据集'})).not.toContainText('导出当前建设中的实时数据')
  await page.getByRole('dialog',{name:'导出数据集'}).getByRole('button',{name:'取消'}).click()
  await page.locator('.member-grid article').first().click()
  await page.getByRole('button',{name:'导出',exact:true}).click()
  const exportDialog = page.getByRole('dialog',{name:'导出数据集'})
  await expect(exportDialog.getByRole('radio',{name:/导出当前/})).toBeChecked()
  await expect(exportDialog.getByRole('checkbox',{name:'导出关联标注'})).not.toBeChecked()
  await expect(exportDialog).toContainText('已选 1 项')
  await expect(exportDialog).not.toContainText('已选 1 项成员')
  await page.getByRole('button',{name:'确认导出'}).click()
  await expect.poll(()=>exports.length).toBe(1)
  expect(exports[0]).toMatchObject({export_type:'current',asset_ids:['a'],include_annotations:false})
  await page.getByRole('button',{name:'导出',exact:true}).click()
  await exportDialog.getByRole('radio',{name:/导出全部/}).check()
  await exportDialog.getByRole('checkbox',{name:'导出关联标注'}).check()
  await page.getByRole('button',{name:'确认导出'}).click()
  await expect.poll(()=>exports.length).toBe(2)
  expect(exports[1]).toMatchObject({export_type:'all',include_annotations:true})
  await page.getByRole('button',{name:'导出',exact:true}).click()
  await exportDialog.getByRole('radio',{name:'导出指定分类'}).check()
  await expect(exportDialog.getByRole('checkbox',{name:'导出关联标注'})).not.toBeChecked()
  await exportDialog.getByRole('checkbox',{name:'导出关联标注'}).check()
  await expect(exportDialog.getByRole('button',{name:'确认导出'})).toBeDisabled()
  await exportDialog.locator('.export-split-options .split-train').click()
  await exportDialog.locator('.export-split-options .split-test').click()
  await exportDialog.getByRole('button',{name:'确认导出'}).click()
  await expect.poll(()=>exports.length).toBe(3)
  expect(exports[2]).toMatchObject({export_type:'categories',splits:['train','test'],include_annotations:true})
  await page.getByRole('button',{name:'自动分配类型'}).click()
  await page.locator('.split-conflicts summary').click()
  await page.locator('.split-conflicts').getByRole('button',{name:/one-very-long-image-filename.jpg/}).click()
  await expect(page.locator('.member-location-label')).toContainText('one-very-long-image-filename.jpg')
  await expect(page.locator('.member-grid article').first()).toHaveAttribute('aria-checked','true')
})

test('自定义分类可管理，切换不分类后隐藏分类操作', async ({ page }) => {
  await mockApi(page)
  await page.route('**/api/v1/tag-definitions',route=>json(route,{items:[{key:'project',name:'项目',values:['烟火检测'],built_in:true},{key:'status',name:'状态',values:['待整理'],built_in:true}]}))
  const dataset:any={id:'dataset-rule',name:'分类规则测试',status:'待整理',projects:['烟火检测'],member_count:1,counts:{image:1},classification_rule:'custom',custom_categories:{custom_a:'第一阶段'}}
  const categoryWrites:unknown[]=[]
  await page.route(/\/api\/v1\/datasets(?:\/.*)?(?:\?.*)?$/,route=>{
    const path=new URL(route.request().url()).pathname
    if(path.endsWith('/creators'))return json(route,{items:[]})
    if(path.endsWith('/split-stats'))return json(route,{image_count:1,counts:{custom_a:0,unassigned:1}})
    if(path.endsWith('/members'))return json(route,{items:[{id:'image',name:'one.jpg',type:'image',size:1,dataset_split:'unassigned'}],total:1})
    if(path.endsWith('/versions')||path.endsWith('/models')||path.endsWith('/tag-distribution'))return json(route,{items:[],total:0})
    if(path.endsWith('/categories')&&route.request().method()==='POST'){categoryWrites.push(route.request().postDataJSON());dataset.custom_categories.custom_b='第二阶段';return json(route,{key:'custom_b',name:'第二阶段'})}
    if(path.endsWith('/categories/custom_b')&&route.request().method()==='PATCH'){const body=route.request().postDataJSON();categoryWrites.push(body);dataset.custom_categories.custom_b=body.name;return json(route,{key:'custom_b',name:body.name})}
    if(path.endsWith('/categories/custom_b')&&route.request().method()==='DELETE'){delete dataset.custom_categories.custom_b;return json(route,{reset_count:0})}
    if(path.endsWith('/dataset-rule')&&route.request().method()==='PATCH'){const body=route.request().postDataJSON();dataset.classification_rule=body.classification_rule;dataset.custom_categories={};return json(route,dataset)}
    if(path.endsWith('/datasets'))return json(route,{items:[dataset],total:1})
    return json(route,dataset)
  })
  await page.addInitScript(value=>localStorage.setItem('cv-archive-session',JSON.stringify(value)),tokens)
  await page.goto('/')
  await page.locator('.sidebar nav').getByRole('button',{name:/数据集/}).click()
  await page.locator('.dataset-table').getByRole('button',{name:/分类规则测试/}).click()
  await page.getByRole('button',{name:'数据管理'}).click()
  await expect(page.locator('.split-summary')).toContainText('第一阶段')
  await page.getByRole('button',{name:'分类管理'}).click()
  const manager=page.getByRole('dialog',{name:'分类管理'})
  await manager.getByRole('button',{name:'新增分类'}).click()
  await manager.getByPlaceholder('请输入分类名称').fill('第二阶段')
  await manager.getByRole('button',{name:'确认新增'}).click()
  await expect(page.locator('.split-summary')).toContainText('第二阶段')
  expect(categoryWrites).toEqual([{name:'第二阶段'}])
  await manager.locator('.category-editor-row').filter({hasText:'第二阶段'}).getByRole('button',{name:'编辑'}).click()
  await manager.getByPlaceholder('请输入分类名称').fill('第二期')
  await manager.getByRole('button',{name:'保存修改'}).click()
  await expect(manager.locator('.category-editor-row')).toContainText(['第一阶段','第二期'])
  await manager.locator('.category-editor-row').filter({hasText:'第二期'}).getByRole('button',{name:'删除'}).click()
  const deleteDialog=page.getByRole('dialog',{name:'删除数据集分类'})
  await expect(deleteDialog).toContainText('该分类下的图片将回到未划分')
  await deleteDialog.getByRole('button',{name:'确认删除'}).click()
  await expect(manager.locator('.category-editor-row')).toHaveCount(1)
  await manager.getByRole('button',{name:'关闭',exact:true}).click()
  page.once('dialog',dialog=>dialog.accept())
  await page.getByRole('button',{name:'编辑',exact:true}).first().click()
  await page.getByLabel('分类规则',{exact:true}).selectOption('none')
  await page.getByRole('button',{name:'保存',exact:true}).click()
  await expect(page.locator('.split-summary')).toHaveCount(0)
  await expect(page.getByRole('button',{name:'自动分配类型'})).toHaveCount(0)
  await expect(page.locator('.member-grid .split-badge')).toHaveCount(0)
})

test('按标签分类仅在确认分配后保存分类和图片归属', async ({ page }) => {
  await mockApi(page)
  await page.route('**/api/v1/tag-definitions',route=>json(route,{items:[{key:'subject',name:'主体分类',values:['猫','狗']},{key:'project',name:'项目',values:['测试项目']}]}))
  const dataset:any={id:'dataset-tag',name:'标签分类测试',status:'待整理',projects:['测试项目'],member_count:2,counts:{image:2},classification_rule:'custom',custom_categories:{}}
  let applied=0
  await page.route(/\/api\/v1\/datasets(?:\/.*)?(?:\?.*)?$/,route=>{
    const path=new URL(route.request().url()).pathname
    if(path.endsWith('/creators'))return json(route,{items:[]})
    if(path.endsWith('/split-stats'))return json(route,{image_count:2,counts:{unassigned:applied?0:2,custom_cat:applied?1:0,custom_dog:applied?1:0}})
    if(path.endsWith('/members'))return json(route,{items:[{id:'cat',name:'cat.jpg',type:'image',size:1,dataset_split:applied?'custom_cat':'unassigned'},{id:'dog',name:'dog.jpg',type:'image',size:1,dataset_split:applied?'custom_dog':'unassigned'}],total:2})
    if(path.endsWith('/versions')||path.endsWith('/models')||path.endsWith('/tag-distribution'))return json(route,{items:[],total:0})
    if(path.endsWith('/auto-split/by-tag/preview'))return json(route,{tag_key:'subject',tag_name:'主体分类',categories:{custom_cat:'猫',custom_dog:'狗'},new_categories:{custom_cat:'猫',custom_dog:'狗'},counts:{custom_cat:1,custom_dog:1},matched_count:2,changed_count:2,missing_count:0,ambiguous_count:0,invalid_count:0,token:'a'.repeat(64)})
    if(path.endsWith('/auto-split/by-tag')){applied++;dataset.custom_categories={custom_cat:'猫',custom_dog:'狗'};return json(route,{matched_count:2})}
    if(path.endsWith('/datasets'))return json(route,{items:[dataset],total:1})
    return json(route,dataset)
  })
  await page.addInitScript(value=>localStorage.setItem('cv-archive-session',JSON.stringify(value)),tokens)
  await page.goto('/')
  await page.locator('.sidebar nav').getByRole('button',{name:/数据集/}).click()
  await page.locator('.dataset-table').getByRole('button',{name:/标签分类测试/}).click()
  await page.getByRole('button',{name:'数据管理'}).click()
  await page.getByRole('button',{name:'自动分配类型'}).click()
  await expect(page.getByRole('dialog',{name:'自动分配类型'}).locator('.dialog-actions button')).toHaveText(['取消','按标签分类','确认分配'])
  await page.getByRole('button',{name:'按标签分类'}).click()
  const selector=page.getByRole('dialog',{name:'选择分类标签'})
  await expect(selector.getByText('选择一个标签，预览各标签值对应的图片数量。')).toHaveCount(0)
  await expect(selector.locator('.tag-split-field')).toHaveCSS('gap','10px')
  await selector.getByRole('button',{name:'标签名称'}).click()
  await page.getByRole('listbox',{name:'标签名称'}).getByRole('option',{name:'主体分类'}).click()
  await page.getByRole('button',{name:'确认选择'}).click()
  const dialog=page.getByRole('dialog',{name:'自动分配类型'})
  await expect(dialog.locator('.dialog-actions button')).toHaveText(['取消','返回比例分配','确认分配'])
  await expect(dialog.locator('.auto-split-ratios input')).toHaveCount(2)
  await expect(dialog.locator('.auto-split-ratios input').first()).toHaveValue('1')
  expect(applied).toBe(0)
  await dialog.getByRole('button',{name:'取消'}).click()
  expect(applied).toBe(0)
  await page.getByRole('button',{name:'自动分配类型'}).click()
  await page.getByRole('button',{name:'按标签分类'}).click()
  await page.getByRole('dialog',{name:'选择分类标签'}).getByRole('button',{name:'标签名称'}).click()
  await page.getByRole('listbox',{name:'标签名称'}).getByRole('option',{name:'主体分类'}).click()
  await page.getByRole('button',{name:'确认选择'}).click()
  await dialog.getByRole('button',{name:'确认分配'}).click()
  await expect(page.locator('.split-summary')).toContainText('猫')
  expect(applied).toBe(1)
})

test('已有关联只能编辑备注并保持模型和版本不变', async ({ page }) => {
  await mockApi(page)
  const dataset = { id: 'dataset-1', name: '烟火训练集', remark: '', status: '待整理', projects: ['烟火检测'], member_count: 0, counts: {} }
  let remark = '原备注'
  let metricValue = '0.95'
  const patches: unknown[] = []
  await page.route(/\/api\/v1\/datasets(?:\/.*)?(?:\?.*)?$/, async route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/creators')) return json(route, { items: [] })
    if (path.endsWith('/datasets')) return json(route, { items: [dataset], total: 1 })
    if (path.endsWith('/members')) return json(route, { items: [], total: 0 })
    if (path.endsWith('/tag-distribution')) return json(route, { items: [] })
    if (path.endsWith('/versions')) return json(route, { items: [{ id: 'version-1', version: 'v1', member_count: 0 }] })
    if (path.endsWith('/models')) return json(route, { items: [{ relation: { id: 'relation-1', provenance: { remark } }, model: { id: 'model-1', name: '检测模型' }, version: { id: 'version-1', version: 'v1' }, configured_parameters: metricValue ? [{id:'accuracy',name:'准确率',category:'图像分类',value:metricValue}] : [] }] })
    if (path.endsWith('/models/relation-1') && route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON()
      patches.push(body)
      remark = body.remark
      return json(route, { relation: { id: 'relation-1', provenance: { remark } } })
    }
    return json(route, dataset)
  })
  await page.route(/\/api\/v1\/assets\/model-1\/parameters$/, route => {
    if (route.request().method() === 'PATCH') metricValue = route.request().postDataJSON().values.accuracy || ''
    return json(route, {asset_id:'model-1',items:[{id:'accuracy',name:'准确率',category:'图像分类',description:'分类正确的样本比例',value:metricValue||null}]})
  })
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.locator('.sidebar nav').getByRole('button', { name: /数据集/ }).click()
  await page.locator('.dataset-table').getByRole('button', { name: /烟火训练集/ }).click()
  await page.getByRole('button', { name: '模型管理' }).click()
  await expect(page.locator('.dataset-models article')).toContainText('关联数据集版本：v1')
  await expect(page.locator('.dataset-models article')).not.toContainText('由v1版本数据集训练')
  await expect(page.locator('.dataset-models article .model-summary')).toContainText('准确率：0.95')
  await expect(page.locator('.dataset-models article .model-summary .model-version')).toHaveText('关联数据集版本：v1')
  await expect(page.locator('.model-relation-actions button')).toHaveText(['编辑参数', '编辑备注', '删除关联'])
  await page.getByRole('button', {name:'编辑参数'}).click()
  const parametersDialog = page.getByRole('dialog', {name:'参数配置'})
  await expect(parametersDialog.getByRole('textbox', {name:'准确率'})).toHaveValue('0.95')
  await parametersDialog.getByRole('textbox', {name:'准确率'}).fill('0.98')
  await parametersDialog.getByRole('button', {name:'保存参数'}).click()
  await expect(page.locator('.dataset-models article .model-summary')).toContainText('准确率：0.98')
  await page.getByRole('button', { name: '编辑备注' }).click()
  const dialog = page.getByRole('dialog', { name: '编辑关联备注' })
  await expect(dialog).toContainText('检测模型 · v1')
  await expect(dialog.locator('select')).toHaveCount(0)
  await dialog.getByRole('textbox', { name: '备注' }).fill('修订备注')
  await dialog.getByRole('button', { name: '保存备注' }).click()
  await expect(page.locator('.dataset-models article')).toContainText('修订备注')
  await expect(page.locator('.dataset-models article')).toContainText('v1')
  await page.getByRole('button', { name: '编辑备注' }).click()
  await page.getByRole('dialog', { name: '编辑关联备注' }).getByRole('textbox', {name:'备注'}).fill('')
  await page.getByRole('dialog', { name: '编辑关联备注' }).getByRole('button', {name:'保存备注'}).click()
  await expect(page.locator('.dataset-models article .model-summary>span')).toHaveCount(0)
  expect(patches).toEqual([{ remark: '修订备注' }, { remark: '' }])
})

test('添加模型关联时按模型备注自动填写且空备注不覆盖手动输入', async ({ page }) => {
  await mockApi(page)
  const dataset = { id: 'dataset-1', name: '烟火训练集', remark: '', status: '待整理', projects: ['烟火检测'], member_count: 0, counts: {} }
  await page.route(/\/api\/v1\/datasets(?:\/.*)?(?:\?.*)?$/, route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/creators')) return json(route, { items: [] })
    if (path.endsWith('/datasets')) return json(route, { items: [dataset], total: 1 })
    if (path.endsWith('/members')) return json(route, { items: [], total: 0 })
    if (path.endsWith('/tag-distribution')) return json(route, { items: [] })
    if (path.endsWith('/versions')) return json(route, { items: [{ id: 'version-1', version: 'v1', member_count: 0 }] })
    if (path.endsWith('/models')) return json(route, { items: [] })
    return json(route, dataset)
  })
  const modelRequests:string[] = []
  await page.route(/\/api\/v1\/assets\/model-options(?:\?.*)?$/, route => {
    const params = new URL(route.request().url()).searchParams
    modelRequests.push(route.request().url())
    if (params.get('q')) return json(route, {items:[{id:'model-1',name:'有备注模型',remark:'模型原备注'}],total:1})
    if (params.get('page') === '1') return json(route, {items:Array.from({length:50},(_,i)=>({id:`filler-${i}`,name:`模型 ${i}`,remark:''})),total:52})
    return json(route, { items: [
      { id: 'model-1', name: '有备注模型', remark: '模型原备注' },
      { id: 'model-2', name: '无备注模型', remark: '' },
    ], total: 52 })
  })
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.locator('.sidebar nav').getByRole('button', { name: /数据集/ }).click()
  await page.locator('.dataset-table').getByRole('button', { name: /烟火训练集/ }).click()
  await page.getByRole('button', { name: '模型管理' }).click()
  await page.getByRole('button', { name: /添加模型关联/ }).click()
  const dialog = page.getByRole('heading', { name: '添加模型关联' }).locator('..')
  const modelSelect = dialog.getByRole('combobox',{name:'选择模型'})
  const remark = dialog.getByRole('textbox', { name: '备注' })
  await expect(modelSelect.getByRole('option')).toHaveCount(51)
  await dialog.getByRole('button', {name:'下一页'}).click()
  await expect(modelSelect.getByRole('option')).toHaveCount(3)
  expect(modelRequests.map(url=>new URL(url).searchParams.get('page'))).toEqual(['1','2'])
  await modelSelect.selectOption('model-1')
  await expect(remark).toHaveValue('模型原备注')
  await modelSelect.selectOption('model-2')
  await expect(remark).toHaveValue('')
  await modelSelect.selectOption('model-1')
  await remark.fill('手动关联备注')
  await modelSelect.selectOption('model-2')
  await expect(remark).toHaveValue('手动关联备注')
  await dialog.getByRole('textbox',{name:'搜索模型'}).fill('有备注')
  await expect(modelSelect.getByRole('option')).toHaveCount(2)
  expect(new URL(modelRequests.at(-1) || '').searchParams.get('q')).toBe('有备注')
})

test('数据集详情响应延迟时返回列表不会被旧响应覆盖', async ({ page }) => {
  await mockApi(page)
  const dataset = { id: 'dataset-1', name: '烟火训练集', remark: '', status: '待整理', projects: ['烟火检测'], member_count: 0, counts: {} }
  let releaseDetail: (() => void) | undefined
  let detailRequested: (() => void) | undefined
  const requested = new Promise<void>(resolve => { detailRequested = resolve })
  const gate = new Promise<void>(resolve => { releaseDetail = resolve })
  await page.route(/\/api\/v1\/projects\/overview(?:\?.*)?$/, route => json(route, {
    available_projects: ['烟火检测'], selected_projects: ['烟火检测'],
    summary: { project_count: 1, dataset_count: 1, model_count: 0, file_count: 0 },
    projects: [{ name: '烟火检测', dataset_count: 1, dataset_counts: {}, datasets: [{ id: dataset.id, name: dataset.name, counts: {} }], model_count: 0, models: [], file_count: 0, file_counts: {}, files: [], files_truncated: false }],
  }))
  await page.route(/\/api\/v1\/datasets(?:\/.*)?(?:\?.*)?$/, async route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/creators')) return json(route, { items: [] })
    if (path.endsWith('/datasets')) return json(route, { items: [dataset], total: 1 })
    if (path.endsWith('/datasets/dataset-1')) { detailRequested?.(); await gate; return json(route, dataset) }
    return json(route, { items: [], total: 0 })
  })
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.getByRole('button', { name: /项目概览/ }).click()
  await page.locator('.project-dataset-row').filter({ hasText: dataset.name }).click()
  await requested
  await page.locator('.sidebar nav').getByRole('button', { name: /数据集/ }).click()
  await expect(page.locator('.dataset-table')).toContainText(dataset.name)
  releaseDetail?.()
  await page.waitForTimeout(100)
  await expect(page.locator('.dataset-detail-head')).toHaveCount(0)
})

test('桌面和手机宽度下主要页面可切换且不产生整页横向溢出', async ({ page }) => {
  test.setTimeout(90000)
  await mockApi(page)
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  const permissionsLoaded = page.waitForResponse('**/api/v1/permissions/me')
  await page.goto('/')
  await permissionsLoaded
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 })
    const menus = page.locator('.sidebar nav button')
    for (let index = 0; index < await menus.count(); index++) {
      await menus.nth(index).click()
      await expect(page.locator('main')).toBeVisible()
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      expect(overflow, `菜单 ${index + 1} 在 ${width}px 宽度下横向溢出`).toBeLessThanOrEqual(1)
    }
  }
})

test('标签与格式管理页保持独立展示和操作入口', async ({ page }) => {
  await mockApi(page)
  await page.route('**/api/v1/tag-definitions', route => json(route, { items: [{ key: 'scene', name: '场景', color: '#123456', values: ['室内'], built_in: false }] }))
  await page.route('**/api/v1/format-definitions', route => json(route, { items: [{ asset_type: 'image', extensions: ['.jpg'], remark: '图像', built_in: false }] }))
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.getByRole('button', { name: '标签管理' }).click()
  await expect(page.locator('.tag-admin')).toContainText('室内')
  await expect(page.getByRole('button', { name: '新建标签字段' })).toBeVisible()
  await page.getByRole('button', { name: '格式管理' }).click()
  await expect(page.locator('.tag-admin')).toContainText('.jpg')
  await expect(page.getByRole('button', { name: '新增格式' })).toBeVisible()
})

test('中文标签备注会独立保存且自动生成合法内部标识', async ({ page }) => {
  await mockApi(page)
  let tags: any[] = []
  let created: any = null
  let updated: any = null
  await page.route('**/api/v1/tag-definitions', route => {
    if (route.request().method() === 'POST') {
      created = route.request().postDataJSON()
      tags = [{...created, built_in:false}]
      return json(route, tags[0], 201)
    }
    return json(route, {items:tags})
  })
  await page.route(/\/api\/v1\/tag-definitions\/[^/?]+$/, route => {
    updated = route.request().postDataJSON()
    tags = [{...tags[0], ...updated}]
    return json(route, tags[0])
  })
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.getByRole('button', {name:'标签管理'}).click()
  await page.getByRole('button', {name:'新建标签字段'}).click()
  const dialog = page.locator('.tag-dialog')
  await dialog.getByPlaceholder('例如 天气').fill('缺陷类型')
  await dialog.getByPlaceholder('请输入备注（选填）').fill('视觉算法检测的缺陷类型')
  await dialog.getByRole('button', {name:'新增'}).click()
  await dialog.getByPlaceholder('请输入标签值').fill('漏件')
  await dialog.getByLabel('颜色值').fill('#xyz')
  await dialog.getByRole('button', {name:'保存标签'}).click()
  expect(created).toBeNull()
  await dialog.getByLabel('颜色值').fill('#2fa783')
  await dialog.getByRole('button', {name:'保存标签'}).click()
  await expect.poll(() => created).not.toBeNull()
  expect(created.key).toMatch(/^tag_[a-f0-9]{32}$/)
  expect(created.name).toBe('缺陷类型')
  expect(created.remark).toBe('视觉算法检测的缺陷类型')
  await expect(page.locator('.tag-admin')).toContainText('视觉算法检测的缺陷类型')
  await page.locator('.tag-admin').getByRole('button', {name:'修改'}).click()
  await expect(dialog.getByPlaceholder('请输入备注（选填）')).toHaveValue('视觉算法检测的缺陷类型')
  await dialog.getByPlaceholder('请输入备注（选填）').fill('缺陷识别')
  await dialog.getByRole('button', {name:'保存标签'}).click()
  await expect.poll(() => updated?.remark).toBe('缺陷识别')
  await expect(page.locator('.tag-admin')).toContainText('缺陷识别')
})

test('数据集所属项目必选、支持多选并跳转到项目修改弹窗', async ({ page }) => {
  await mockApi(page)
  await page.route('**/api/v1/tag-definitions', route => json(route, { items: [
    { key: 'project', name: '项目', values: ['烟火检测', '安全帽'], color: '#2764c6', built_in: true },
    { key: 'status', name: '状态', values: ['待整理', '已标注'], built_in: true },
  ] }))
  await page.route('**/api/v1/datasets', route => json(route, { items: [], total: 0 }))
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.getByRole('button', { name: /数据集/ }).first().click()
  await page.getByRole('button', { name: /新建数据集/ }).first().click()
  const dialog = page.locator('.dataset-dialog').first()
  const fieldSizes = await dialog.locator('input[placeholder="请输入名称"], textarea, #dataset-classification-rule, select').evaluateAll(fields => fields.map(field => getComputedStyle(field).fontSize))
  expect(new Set(fieldSizes)).toEqual(new Set(['14px']))
  expect(await dialog.locator('#dataset-classification-rule option').first().evaluate(option => getComputedStyle(option).fontSize)).toBe('14px')
  await dialog.getByLabel('分类规则说明').hover()
  await expect(dialog.getByRole('tooltip')).toContainText('标准：按训练集、验证集、测试集分类，沿用现有规则。')
  await expect(dialog.getByRole('tooltip')).toContainText('自定义：可自行管理分类，并按比例自动分配图片。')
  await dialog.getByPlaceholder('请输入名称').fill('测试数据集')
  await expect(dialog.getByRole('button', { name: '保存', exact: true })).toBeDisabled()
  await dialog.getByRole('group', { name: '所属项目' }).getByLabel('烟火检测').check()
  await dialog.getByRole('group', { name: '所属项目' }).getByLabel('安全帽').check()
  await expect(dialog.getByRole('group', { name: '所属算法' })).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: '保存', exact: true })).toBeEnabled()
  await dialog.getByRole('button', { name: '新增项目' }).click()
  await expect(page.getByRole('heading', { name: '标签管理' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '修改标签字段' })).toBeVisible()
  await expect(page.locator('.tag-dialog input[placeholder="请输入备注（选填）"]')).toHaveValue('')
  await page.locator('.tag-dialog .close').click()
  await page.getByRole('button', { name: /数据集/ }).first().click()
  await expect(page.locator('.dataset-dialog').getByPlaceholder('请输入名称')).toHaveValue('测试数据集')
  await expect(page.locator('.dataset-dialog').getByRole('group', { name: '所属项目' }).getByLabel('安全帽')).toBeChecked()
})

test('数据集新增和编辑均保存所属项目', async ({ page }) => {
  await mockApi(page)
  await page.route('**/api/v1/tag-definitions', route => json(route, { items: [
    { key: 'project', name: '项目', values: ['烟火检测', '安全帽'], built_in: true },
    { key: 'status', name: '状态', values: ['待整理', '已标注'], built_in: true },
  ] }))
  let created: any = null
  let updated: any = null
  await page.route(/\/api\/v1\/datasets(?:\/.*)?(?:\?.*)?$/, route => {
    const path = new URL(route.request().url()).pathname
    const dataset = { id: 'dataset-1', name: '测试数据集', remark: '', status: updated?.status || created?.status || '待整理', projects: updated?.projects || created?.projects || [], member_count: 0, counts: {} }
    if (path.endsWith('/creators')) return json(route, { items: [] })
    if (path.endsWith('/members') || path.endsWith('/versions') || path.endsWith('/models') || path.endsWith('/tag-distribution')) return json(route, { items: [], total: 0 })
    if (route.request().method() === 'POST') { created = route.request().postDataJSON(); return json(route, { ...dataset, status: created.status, projects: created.projects }, 201) }
    if (route.request().method() === 'PATCH') { updated = route.request().postDataJSON(); return json(route, { ...dataset, ...updated }) }
    if (path.endsWith('/datasets')) return json(route, { items: [], total: 0 })
    return json(route, dataset)
  })
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.getByRole('button', { name: /数据集/ }).first().click()
  await page.getByRole('button', { name: /新建数据集/ }).first().click()
  const dialog = page.locator('.dataset-dialog').first()
  await dialog.getByPlaceholder('请输入名称').fill('测试数据集')
  await dialog.getByRole('group', { name: '所属项目' }).getByLabel('烟火检测').check()
  await dialog.getByRole('group', { name: '所属项目' }).getByLabel('安全帽').check()
  await dialog.getByLabel('状态').selectOption('已标注')
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect.poll(() => created?.projects).toEqual(['烟火检测', '安全帽'])
  expect(created?.status).toBe('已标注')
  await expect(page.locator('.dataset-summary')).toContainText('状态')
  await expect(page.locator('.dataset-summary .dataset-status')).toHaveText('已标注')
  await expect(page.locator('.dataset-title .dataset-status')).toHaveCount(0)
  const summaryRows = await page.locator('.dataset-summary > div').evaluateAll(items => items.map(item => Math.round(item.getBoundingClientRect().top)))
  expect(new Set(summaryRows).size).toBe(1)
  expect(created).not.toHaveProperty('algorithms')
  await page.locator('.dataset-detail-actions').getByRole('button', { name: '编辑' }).click()
  expect(await dialog.locator('input[placeholder="请输入名称"], textarea, #dataset-classification-rule, select').evaluateAll(fields => [...new Set(fields.map(field => getComputedStyle(field).fontSize))])).toEqual(['14px'])
  await dialog.getByLabel('分类规则说明').hover()
  await expect(dialog.getByRole('tooltip')).toBeVisible()
  await expect(dialog.getByRole('group', { name: '所属项目' }).getByLabel('烟火检测')).toBeChecked()
  await dialog.getByRole('group', { name: '所属项目' }).getByLabel('安全帽').uncheck()
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect.poll(() => updated?.projects).toEqual(['烟火检测'])
  expect(updated).not.toHaveProperty('algorithms')
})

test('回收站独立页面可选择、翻页并确认还原', async ({ page }) => {
  await mockApi(page)
  await page.route('**/api/v1/permissions/me', route => json(route, {
    role: 'admin', menus: ['overview', 'library', 'trash'].map(key => ({ key, name: key })),
    actions: [{ key: 'trash_manage', name: '管理回收站' }],
  }))
  const requests: number[] = []
  await page.route('**/api/v1/assets/trash/items**', route => {
    const pageNumber = Number(new URL(route.request().url()).searchParams.get('page') || 1)
    requests.push(pageNumber)
    return json(route, { items: [{ id: `trash-${pageNumber}`, name: `已删除素材 ${pageNumber}.jpg`, type: 'image', status: 'deleted', size: 1024, tags: {}, created_at: '2026-10-01T00:00:00Z' }], total: 51 })
  })
  let restored: unknown = null
  await page.route('**/api/v1/assets/trash/restore', async route => {
    restored = route.request().postDataJSON()
    return json(route, { succeeded: ['trash-2'], failed: [] })
  })
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.getByRole('button', { name: /回收站/ }).click()
  await expect(page.getByRole('heading', { name: '回收站' })).toBeVisible()
  await expect(page.locator('.trash-shell')).toContainText('已删除素材 1.jpg')
  await page.locator('.trash-shell .pagination button').last().click()
  await expect(page.locator('.trash-shell')).toContainText('已删除素材 2.jpg')
  expect(requests).toEqual([1, 2])
  await page.getByRole('button', { name: '选择 已删除素材 2.jpg' }).click()
  await page.locator('.page-head').getByRole('button', { name: '还原' }).click()
  await expect(page.getByText('确定要还原1项吗？')).toBeVisible()
  await page.getByRole('button', { name: '确认还原', exact: true }).click()
  await expect.poll(() => restored).toEqual({ asset_ids: ['trash-2'] })
})

test('登录后才加载系统概览', async ({ page }) => {
  let loads = 0
  await mockApi(page)
  await page.route('**/api/v1/system/overview', route => {
    loads++
    return json(route, { counts: { assets: 6 }, asset_types: {}, recent_activity: [] })
  })
  await page.goto('/')
  expect(loads).toBe(0)
  await page.getByLabel('用户名', { exact: true }).fill('admin')
  await page.getByLabel('密码', { exact: true }).fill('admin')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page.locator('.overview-cards')).toContainText('6')
  expect(loads).toBe(1)
})

test('刷新 Cookie 失效时清理本地会话并返回登录页', async ({ page }) => {
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/auth/refresh')) return json(route, { error: { message: '刷新令牌无效' } }, 401)
    return json(route, {})
  })
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), {
    access_expires_at: tokens.access_expires_at,
    user: tokens.user,
  })
  await page.goto('/')

  await expect(page.getByRole('heading', { name: '登录', exact: true })).toBeVisible()
  await expect.poll(() => page.evaluate(() => localStorage.getItem('cv-archive-session'))).toBeNull()
})

test('素材库卡片表格和详情标签使用标签管理颜色', async ({ page }) => {
  const asset = {id:'colored-image',name:'彩色标签.jpg',type:'image',size:10,status:'ready',tags:{project:'烟火检测',data_source:'生产数据'},media:{},created_at:'2026-11-07T01:00:00Z'}
  await mockApi(page,[asset])
  await page.route('**/api/v1/tag-definitions',route=>json(route,{items:[
    {key:'project',name:'项目',color:'#2764c6',values:['烟火检测']},
    {key:'data_source',name:'数据来源',color:'#0d9488',values:['生产数据']},
  ]}))
  await page.addInitScript(value=>localStorage.setItem('cv-archive-session',JSON.stringify(value)),tokens)
  await page.goto('/')
  await page.getByRole('button',{name:/素材库/}).click()
  const cardTags = page.locator('.asset-card .asset-tag')
  await expect(cardTags).toHaveCount(2)
  await expect(cardTags.first()).toHaveCSS('--tag-color','#2764c6')
  await expect(cardTags.nth(1)).toHaveCSS('--tag-color','#0d9488')
  await page.getByRole('button',{name:'表格',exact:true}).click()
  const tableTags = page.locator('.asset-custom-row:not(.head) .asset-tag')
  await expect(tableTags).toHaveCount(2)
  await expect(tableTags.nth(1)).toHaveCSS('--tag-color','#0d9488')
  await page.locator('.asset-custom-row:not(.head)').click()
  const detailTags = page.locator('.detail-tags .asset-tag')
  await expect(detailTags).toHaveCount(2)
  await expect(detailTags.first()).toHaveCSS('--tag-color','#2764c6')
  await page.locator('.detail-sheet .close').click()
  await page.locator('.skin-picker select').selectOption('command')
  const darkText = await tableTags.first().evaluate(element=>getComputedStyle(element).color)
  const darkBackground = await tableTags.first().evaluate(element=>getComputedStyle(element).backgroundColor)
  expect(darkText).not.toBe(darkBackground)
  await expect(tableTags.first()).toHaveCSS('--tag-color','#2764c6')
})

test('素材库导出按所选图片决定是否附带关联标注', async ({ page }) => {
  const assets = [
    {id:'image-1',name:'有标注.jpg',type:'image',size:10,status:'ready',tags:{},media:{},created_at:'2026-11-07T01:00:00Z'},
    {id:'image-2',name:'无标注.jpg',type:'image',size:10,status:'ready',tags:{},media:{},created_at:'2026-11-07T01:00:00Z'},
  ]
  await mockApi(page, assets)
  const submissions: Array<Record<string,unknown>> = []
  await page.route('**/api/v1/exports/annotation-preview', route => {
    const selected = route.request().postDataJSON().asset_ids as string[]
    return json(route, {annotation_count:selected.includes('image-1') ? 1 : 0})
  })
  await page.route('**/api/v1/exports', route => {
    submissions.push(route.request().postDataJSON())
    return json(route, {id:`job-${submissions.length}`,state:'queued'}, 202)
  })
  await page.addInitScript(value=>localStorage.setItem('cv-archive-session',JSON.stringify(value)),tokens)
  await page.goto('/')
  await page.getByRole('button',{name:/素材库/}).click()
  await page.getByRole('button',{name:'选择 有标注.jpg'}).click()
  await page.locator('.batch-bar').getByRole('button',{name:'导出'}).click()
  const dialog = page.getByRole('dialog',{name:'导出素材'})
  await expect(dialog.getByRole('combobox',{name:'关联标注'})).toHaveValue('exclude')
  await dialog.getByRole('button',{name:'确认导出'}).click()
  expect(submissions[0]).toMatchObject({asset_ids:['image-1'],include_annotations:false})
  await page.locator('.batch-bar').getByRole('button',{name:'导出'}).click()
  await dialog.getByRole('combobox',{name:'关联标注'}).selectOption('include')
  await dialog.getByRole('button',{name:'确认导出'}).click()
  expect(submissions[1]).toMatchObject({asset_ids:['image-1'],include_annotations:true})
  await page.getByRole('button',{name:'选择 有标注.jpg'}).click()
  await page.getByRole('button',{name:'选择 无标注.jpg'}).click()
  await page.locator('.batch-bar').getByRole('button',{name:'导出'}).click()
  await expect(dialog.getByRole('combobox',{name:'关联标注'})).toHaveCount(0)
  await dialog.getByRole('button',{name:'确认导出'}).click()
  expect(submissions[2]).toMatchObject({asset_ids:['image-2'],include_annotations:false})
})

async function json(route: Route, body: unknown, status = 200) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
}

async function mockApi(
  page: Page,
  assetRows: Record<string, unknown>[] = [],
  filteredAssetTotal = assetRows.length,
  sessionTokens = tokens,
) {
  await page.route('**/api/v1/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path.endsWith('/auth/login')) return json(route, sessionTokens)
    if (path.endsWith('/auth/logout')) return route.fulfill({ status: 204 })
    if (path.endsWith('/auth/refresh')) return json(route, sessionTokens)
    if (path.endsWith('/permissions/me')) {
      const role = sessionTokens.user.roles[0]
      const annotator = role === 'annotator'
      const custom = role === 'custom'
      return json(route, {
        role,
        menus: (custom
          ? ((sessionTokens.user as any).menu_permissions || [])
          : annotator
          ? ['library', 'datasets', 'relations', 'lineage', 'downloads']
          : ['overview', 'project_overview', 'library', 'datasets', 'relations', 'lineage', 'downloads', 'tags', 'formats', 'parameters', 'admin', 'roles', 'logs']
        ).map(key => ({ key, name: key })),
        actions: (custom
          ? ((sessionTokens.user as any).action_permissions || [])
          : annotator
          ? ['asset_upload', 'asset_edit', 'saved_view_manage', 'dataset_create_edit', 'dataset_members_manage', 'dataset_version_publish', 'relation_manage', 'export_create']
          : ['asset_upload', 'asset_edit', 'asset_delete', 'saved_view_manage', 'dataset_create_edit', 'dataset_members_manage', 'dataset_version_publish', 'dataset_version_restore', 'dataset_delete', 'dataset_model_manage', 'relation_manage', 'relation_revoke', 'export_create', 'trash_manage', 'tag_manage', 'format_manage', 'parameter_manage', 'user_manage', 'role_manage']
        ).map(key => ({ key, name: key })),
      })
    }
    if (path.endsWith('/users')) return json(route, { items: [] })
    if (path.endsWith('/role-templates/role-1') && request.method() === 'DELETE') return json(route, { error: { code: 'ROLE_IN_USE', message: '已有用户zhangsan绑定该角色，不可删除' } }, 409)
    if (path.endsWith('/role-templates/role-1') && request.method() === 'PUT') return json(route, { id: 'role-1', name: '质检角色' })
    if (path.endsWith('/role-impact/role-1')) return json(route, {
      affected_count: 2, active_count: 1, disabled_count: 1, users_truncated: false,
      users: [{ username: 'zhangsan', status: 'active' }, { username: 'lisi', status: 'disabled' }],
      usernames: ['zhangsan', 'lisi'], menus_added: ['datasets'], menus_removed: [],
      actions_added: ['dataset_create_edit'], actions_removed: ['asset_edit'],
    })
    if (path.endsWith('/roles')) {
      const menus = [
        ['project_overview', '项目概览'], ['library', '素材库'], ['datasets', '数据集管理'], ['relations', '关联关系'], ['lineage', '模型溯源'],
        ['downloads', '任务中心'], ['trash', '回收站'], ['tags', '标签管理'], ['formats', '格式管理'], ['parameters', '参数管理'],
        ['admin', '用户管理'], ['roles', '角色管理'], ['logs', '系统日志'],
      ].map(([key, name]) => ({ key, name }))
      const actions = [
        ['asset_upload', '上传素材', 'library'], ['asset_edit', '编辑素材', 'library'], ['asset_delete', '删除素材', 'library'],
        ['saved_view_manage', '管理保存视图', 'library'], ['dataset_create_edit', '创建编辑数据集', 'datasets'],
        ['dataset_members_manage', '管理数据集成员', 'datasets'], ['dataset_version_publish', '发布数据集版本', 'datasets'],
        ['dataset_version_restore', '恢复数据集版本', 'datasets'], ['dataset_delete', '删除数据集', 'datasets'],
        ['dataset_model_manage', '管理模型关联', 'relations'], ['relation_manage', '管理关联关系', 'relations'],
        ['relation_revoke', '撤销关联关系', 'relations'], ['export_create', '创建导出', 'downloads'],
        ['trash_manage', '管理回收站', 'trash'], ['tag_manage', '管理标签', 'tags'],
        ['format_manage', '管理格式', 'formats'], ['parameter_manage', '管理模型指标参数', 'parameters'], ['user_manage', '管理用户', 'admin'], ['role_manage', '管理角色', 'roles'],
      ].map(([key, name, menu]) => ({ key, name, menu }))
      return json(route, {
        items: [{ key: 'admin', name: '管理员', built_in: true, menu_permissions: menus.map(item => item.key), action_permissions: actions.map(item => item.key) }, { key: 'data_manager', name: '数据管理员', built_in: false, menu_permissions: ['overview','library','datasets'], action_permissions: ['asset_edit'] }],
        menus,
        actions,
        templates: [{ id: 'role-1', name: '质检角色', built_in: false, menu_permissions: ['overview','library'], action_permissions: ['asset_edit'] }],
      })
    }
    if (path.endsWith('/assets/stats')) return json(route, { total: assetRows.length, untagged: assetRows.length, by_type: { other: assetRows.length }, storage: { total: 0, used: 0, free: 0 } })
    if (path.endsWith('/metric-categories')) return json(route, { items: ['图像分类', '目标检测', '语义分割', '实例分割', 'OCR', '姿态和关键点'].map(name => ({id:`category-${name}`, name, built_in:true})) })
    if (path.endsWith('/metric-definitions')) return json(route, { items: [] })
    if (path.endsWith('/system/health')) return json(route, { status: 'ok', checks: { mongodb: true, minio: true, redis: true } })
    if (path.endsWith('/system/overview')) return json(route, { counts: { assets: assetRows.length, datasets: 2, relations: 3, running_jobs: 1, failed_jobs: 0 }, asset_types: { image: assetRows.length }, recent_activity: [] })
    if (path.endsWith('/system/search')) return json(route, { query: '示例', groups: [{ type: 'asset', label: '素材', total: 12, items: [{ id: 'asset-1', name: '示例素材.jpg', type: 'image', remark: '全局结果' }] }] })
    if (path.endsWith('/audit-logs')) return json(route, { items: [{ id: 'audit-1', actor_id: 'admin', actor_username: 'admin', action: 'user.updated', object_type: 'user', object_id: 'user-1', object_name: '测试用户', changes: { status: 'active', roles: ['viewer'], password_changed: false, size: 1048576 }, outcome: 'success', response_status: 200, client_ip: '127.0.0.1', request_id: 'request-1', created_at: '2026-10-08T01:00:00Z' }], page: 1, page_size: 50, total: 1 })
    if (path.endsWith('/assets/upload-sessions') && request.method() === 'GET') return json(route, { items: [] })
    if (path.endsWith('/assets/trash/items')) return json(route, { items: [], total: 0 })
    if (path.endsWith('/format-definitions')) return json(route, { items: [{ asset_type: 'image', extensions: ['.jpg'] }] })
    if (path.endsWith('/saved-views') || path.endsWith('/tag-definitions')) return json(route, { items: [] })
    if (path.endsWith('/assets/upload-conflicts')) return json(route, {
      total: 1,
      groups: [{ asset_type: 'image', count: 1, items: [{ id: 'old-image', name: 'same.jpg', type: 'image', size: 1024, tags: {}, media: {}, has_active_relations: true }] }],
      items: [{ index: 0, filename: 'same.jpg', asset_type: 'image', existing_count: 1, overwrite_target_id: 'old-image', has_active_relations: true }],
    })
    if (path.endsWith('/assets/usage-impact')) return json(route, {
      total: 1, affected_count: 1, details_truncated: false,
      items: [{ id: 'old-image', name: 'same.jpg', type: 'image', relation_count: 0, other_relation_count: 0,
        current_datasets: [{ id: 'dataset-1', name: '烟火数据集' }],
        historical_versions: [{ id: 'version-1', version: 'v1', dataset_id: 'dataset-1', dataset_name: '烟火数据集' }],
        models: [{ id: 'model-1', name: '检测模型' }] }],
    })
    if (path.endsWith('/assets/upload-sessions/batch')) {
      await new Promise(resolve => setTimeout(resolve, 800))
      return json(route, { items: [{ index: 0, error: { code: 'TEST_DELAY', message: '测试上传结束' } }] })
    }
    if (path.endsWith('/assets/old-image')) return json(route, { id: 'old-image', name: 'same.jpg', type: 'image', size: 1024, tags: {}, media: {}, status: 'ready', created_at: '2026-09-26T01:00:00Z' })
    const assetHistoryMatch = path.match(/\/assets\/([^/]+)\/history$/)
    if (assetHistoryMatch) return json(route, { items: [] })
    const assetDetailMatch = path.match(/\/assets\/([^/]+)$/)
    if (assetDetailMatch) {
      const asset = assetRows.find(item => item.id === assetDetailMatch[1])
      if (asset) return json(route, asset)
    }
    if (path.endsWith('/jobs')) return json(route, { items: [job], total: 1 })
    if (path.endsWith('/datasets/options')) {
      const pageNumber = Number(new URL(request.url()).searchParams.get('page') || 1)
      const items = pageNumber === 1
        ? Array.from({ length: 50 }, (_, index) => ({ id: `dataset-${index + 1}`, name: `数据集 ${index + 1}`, current_version_id: `version-${index + 1}` }))
        : [{ id: 'dataset-51', name: '数据集 51', current_version_id: 'version-51' }]
      return json(route, { items, page: pageNumber, page_size: 50, total: 51 })
    }
    if (/\/datasets\/[^/]+\/versions$/.test(path)) return json(route, { items: [{ id: 'version-1', version: 'v1', member_count: 3 }] })
    if (path.endsWith('/relations')) return json(route, { items: [], total: 0 })
    if (path.endsWith('/assets')) {
      const params = new URL(request.url()).searchParams
      if (params.getAll('asset_type').includes('model')) return json(route, { items: [{ id: 'model-1', name: 'model.pt', type: 'model', extension: '.pt', tags: {} }], total: 1, next_cursor: null })
      return json(route, { items: assetRows, total: filteredAssetTotal, next_cursor: null })
    }
    return json(route, {})
  })
}

test('自动关联标注在任务中心仅显示实际关联数和失败数', async ({ page }) => {
  await mockApi(page)
  await page.route('**/api/v1/jobs?**', route => json(route, {
    items: [{...job, id:'link-job', name:'自动关联标注', type:'annotation_link',
      input:{asset_count:8}, result:{linked:5, existing:2, failed:1}}],
    total:1,
  }))
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.locator('.sidebar nav').getByRole('button',{name:/任务中心/}).click()
  const row = page.locator('.download-table .table-row:not(.head)')
  await expect(row).toHaveCount(1)
  await expect(row.locator('.annotation-link-summary')).toHaveText('已关联 5 · 失败 1')
  await expect(row).not.toContainText(/已存在|8 组/)
})

test('未登录不能关闭登录层，退出后清空任务数据', async ({ page }) => {
  await mockApi(page)
  await page.goto('/')

  await expect(page.getByRole('heading', { name: '登录', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '关闭登录预览' })).toHaveCount(0)
  await page.getByLabel('用户名', { exact: true }).fill('admin')
  await page.getByLabel('密码', { exact: true }).fill('admin')
  await page.getByLabel('保持登录', { exact: true }).uncheck()
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect.poll(() => page.evaluate(() => ({
    local: localStorage.getItem('cv-archive-session'),
    session: sessionStorage.getItem('cv-archive-session'),
  }))).toEqual({ local: null, session: expect.any(String) })
  await page.getByRole('button', { name: /任务中心/ }).click()
  await expect(page.getByText('自动化导出任务')).toBeVisible()
  await expect(page.getByText('5.00 MB')).toBeVisible()
  await expect(page.getByRole('option', { name: '素材处理' })).toHaveCount(0)

  await page.getByRole('button', { name: '退出', exact: true }).click()
  await expect(page.getByRole('heading', { name: '登录', exact: true })).toBeVisible()
  await expect(page.getByText('自动化导出任务')).toHaveCount(0)
})

test('素材库全部数量使用当前筛选结果总数', async ({ page }) => {
  const assetRows = Array.from({ length: 50 }, (_, index) => ({
    id: `image-${index + 1}`,
    name: `图片 ${index + 1}.jpg`,
    type: 'image',
    size: 1024,
    status: 'ready',
    tags: {},
    media: {},
    created_at: '2026-10-02T01:00:00Z',
  }))
  await mockApi(page, assetRows, 100)
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.getByRole('button', { name: /素材库/ }).click()

  await page.locator('.check-list').getByRole('button', { name: /图片/ }).click()

  await expect(page.locator('.content-panel .toolbar').getByText(/当前页/)).toContainText(
    '当前页 50 项 · 全部 100 项',
  )
})

test('素材详情延迟响应不能覆盖下一项或重新打开已关闭详情', async ({ page }) => {
  const assets = ['a','b'].map(id=>({id,name:`${id}.txt`,type:'other',size:12,status:'ready',tags:{},media:{},remark:id}))
  await mockApi(page, assets)
  let release!:()=>void
  let gate = new Promise<void>(resolve=>{release=resolve})
  await page.route('**/api/v1/assets/a',async route=>{await gate;await json(route,assets[0])})
  await page.addInitScript(value=>localStorage.setItem('cv-archive-session',JSON.stringify(value)),tokens)
  await page.goto('/')
  await page.getByRole('button',{name:/素材库/}).click()
  await page.locator('.asset-card').first().locator('.asset-preview').click()
  await page.getByRole('button',{name:'下一项素材'}).click()
  await expect(page.locator('.detail-sheet h2')).toHaveText('b.txt')
  const firstResponse=page.waitForResponse('**/api/v1/assets/a')
  release();await firstResponse;await page.waitForTimeout(100)
  await expect(page.locator('.detail-sheet h2')).toHaveText('b.txt')
  await expect(page.locator('.detail-sheet textarea')).toHaveValue('b')
  gate=new Promise<void>(resolve=>{release=resolve})
  await page.getByRole('button',{name:'上一项素材'}).click()
  await page.locator('.detail-sheet .close').click()
  const closedResponse=page.waitForResponse('**/api/v1/assets/a')
  release();await closedResponse;await page.waitForTimeout(100)
  await expect(page.locator('.detail-sheet')).toHaveCount(0)
})

test('单选长项目名在手机宽度不撑宽页面', async ({page})=>{
  await mockApi(page)
  const name='P'.repeat(100)
  await page.route(/\/api\/v1\/projects\/overview(?:\?.*)?$/,route=>json(route,{available_projects:[name],selected_projects:[name],summary:{project_count:1,dataset_count:0,model_count:0,file_count:0},projects:[]}))
  await page.setViewportSize({width:390,height:844})
  await page.addInitScript(value=>localStorage.setItem('cv-archive-session',JSON.stringify(value)),tokens)
  await page.goto('/')
  await page.getByRole('button',{name:/项目概览/}).click()
  await expect(page.locator('.project-picker-label')).toHaveAttribute('title',name)
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.locator('.project-picker-trigger').click()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('操作历史展示全部加载超过一百条的记录',async({page})=>{
  const asset={id:'history-asset',name:'history.txt',type:'other',size:12,status:'ready',tags:{},media:{}}
  await mockApi(page,[asset])
  const rows=Array.from({length:205},(_,i)=>({id:String(i),action:'asset.updated',actor_username:'admin',created_at:'2026-10-22T00:00:00Z'}))
  const pages:number[]=[]
  await page.route(/\/assets\/history-asset\/history(?:\?.*)?$/,route=>{
    const current=Number(new URL(route.request().url()).searchParams.get('page')||1);pages.push(current)
    return json(route,{items:rows.slice((current-1)*100,current*100),total:205,page:current,page_size:100})
  })
  await page.addInitScript(value=>localStorage.setItem('cv-archive-session',JSON.stringify(value)),tokens)
  await page.goto('/')
  await page.getByRole('button',{name:/素材库/}).click()
  await page.locator('.asset-preview').first().click()
  const history=page.locator('.operation-history')
  await expect(history.locator('li')).toHaveCount(3)
  await history.getByRole('button',{name:'展示全部'}).click()
  await expect(history.locator('li')).toHaveCount(205)
  expect(pages).toEqual([1,2,3])
  await history.getByRole('button',{name:'收起'}).click()
  await expect(history.locator('li')).toHaveCount(3)
})

test('素材详情支持方向键切换且编辑备注时不会误切换', async ({ page }) => {
  const assetRows = [
    { id: 'asset-1', name: '第一项.txt', type: 'other', size: 12, status: 'ready', tags: {}, media: {}, created_at: '2026-10-02T01:00:00Z' },
    { id: 'asset-2', name: '第二项.txt', type: 'other', size: 24, status: 'ready', tags: {}, media: {}, created_at: '2026-10-02T02:00:00Z' },
  ]
  await mockApi(page, assetRows)
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.getByRole('button', { name: /素材库/ }).click()
  await page.locator('.asset-card').first().locator('.asset-preview').click()
  const detail = page.locator('.detail-sheet')
  await expect(detail.getByRole('heading', { name: '第一项.txt' })).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await expect(detail.getByRole('heading', { name: '第二项.txt' })).toBeVisible()
  await detail.getByPlaceholder('请输入素材备注').focus()
  await page.keyboard.press('ArrowLeft')
  await expect(detail.getByRole('heading', { name: '第二项.txt' })).toBeVisible()
  await detail.focus()
  await page.keyboard.press('ArrowLeft')
  await expect(detail.getByRole('heading', { name: '第一项.txt' })).toBeVisible()
})

test('素材操作历史默认三条并可展开和收起，切换素材后恢复折叠', async ({ page }) => {
  const assets = [
    { id: 'asset-1', name: '第一项.txt', type: 'other', size: 12, status: 'ready', tags: {}, media: {}, created_at: '2026-10-02T01:00:00Z' },
    { id: 'asset-2', name: '第二项.txt', type: 'other', size: 24, status: 'ready', tags: {}, media: {}, created_at: '2026-10-02T02:00:00Z' },
  ]
  await mockApi(page, assets)
  await page.route(/\/api\/v1\/assets\/asset-[12]\/history$/, route => json(route, {
    items: Array.from({ length: 5 }, (_, index) => ({
      id: `history-${index}`, action: 'asset.updated', actor_username: `用户${index + 1}`,
      created_at: `2026-10-02T0${index + 1}:00:00Z`,
    })),
  }))
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.getByRole('button', { name: /素材库/ }).click()
  await page.locator('.asset-card').first().locator('.asset-preview').click()
  const history = page.locator('.detail-sheet .operation-history')
  await expect(history.locator('li')).toHaveCount(3)
  await expect(history.getByRole('button', { name: '展示全部' })).toHaveAttribute('aria-expanded', 'false')
  await history.getByRole('button', { name: '展示全部' }).click()
  await expect(history.locator('li')).toHaveCount(5)
  await history.getByRole('button', { name: '收起' }).click()
  await expect(history.locator('li')).toHaveCount(3)
  await history.getByRole('button', { name: '展示全部' }).click()
  await page.getByRole('button', { name: '下一项素材' }).click()
  await expect(history.locator('li')).toHaveCount(3)
})

test('模型详情可配置独立参数并显示未配置', async ({ page }) => {
  const models = [
    { id:'model-1', name:'模型一.onnx', type:'model', size:1024, status:'ready', tags:{}, media:{}, created_at:'2026-10-02T01:00:00Z' },
    { id:'model-2', name:'模型二.onnx', type:'model', size:1024, status:'ready', tags:{}, media:{}, created_at:'2026-10-02T02:00:00Z' },
  ]
  await mockApi(page, models)
  const values:Record<string,Record<string,string|null>> = {'model-1':{}, 'model-2':{accuracy:'0.81'}}
  await page.route(/\/api\/v1\/assets\/model-[12]\/parameters$/, route => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2)!
    if (route.request().method() === 'PATCH') values[id] = route.request().postDataJSON().values
    return json(route, {asset_id:id, items:[
      {id:'accuracy',name:'准确率 (Accuracy)',category:'图像分类',description:'分类正确的样本比例',value:values[id].accuracy || null},
      {id:'map',name:'mAP',category:'目标检测',description:'平均精度',value:values[id].map || null},
    ]})
  })
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.getByRole('button', {name:/素材库/}).click()
  await page.locator('.asset-card').filter({hasText:'模型一.onnx'}).locator('.asset-preview').click()
  const detail = page.locator('.detail-sheet')
  await expect(detail.locator('.detail-actions button')).toHaveText(['参数配置', '查看模型溯源'])
  await detail.getByRole('button', {name:'参数配置'}).click()
  const dialog = page.getByRole('dialog', {name:'参数配置'})
  await expect(dialog.getByRole('textbox', {name:'准确率 (Accuracy)'})).toHaveAttribute('placeholder', '未配置')
  await expect(dialog.getByRole('textbox', {name:'准确率 (Accuracy)'})).toHaveValue('')
  await dialog.getByRole('textbox', {name:'准确率 (Accuracy)'}).fill('0.95')
  await dialog.getByRole('button', {name:'保存参数'}).click()
  await expect(dialog).toHaveCount(0)
  await detail.getByRole('button', {name:'参数配置'}).click()
  await expect(page.getByRole('dialog', {name:'参数配置'}).getByRole('textbox', {name:'准确率 (Accuracy)'})).toHaveValue('0.95')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', {name:'参数配置'})).toHaveCount(0)
  await expect(detail).toBeVisible()
  await expect(detail.getByRole('button', {name:'参数配置'})).toBeVisible()
  await detail.getByRole('button', {name:'参数配置'}).click()
  await page.getByRole('dialog', {name:'参数配置'}).getByRole('button', {name:'取消'}).click()
  await expect(detail.getByRole('button', {name:'查看模型溯源'})).toBeVisible()
  await page.locator('.detail-sheet-stage').click({position:{x:20,y:20}})
  await page.locator('.asset-card').filter({hasText:'模型二.onnx'}).locator('.asset-preview').click()
  await page.locator('.detail-sheet').getByRole('button', {name:'参数配置'}).click()
  await expect(page.getByRole('dialog', {name:'参数配置'}).getByRole('textbox', {name:'准确率 (Accuracy)'})).toHaveValue('0.81')
  expect(values['model-1'].accuracy).toBe('0.95')
})

test('素材详情关联数量可跳转并按素材 ID 精确筛选，零关系不可点击', async ({ page }) => {
  const assets = [
    {id:'asset-1',name:'同名素材.jpg',type:'image',size:100,status:'ready',tags:{},media:{},created_at:'2026-10-02T01:00:00Z'},
    {id:'asset-2',name:'空关系.jpg',type:'image',size:100,status:'ready',tags:{},media:{},created_at:'2026-10-02T02:00:00Z'},
  ]
  await mockApi(page, assets)
  await page.route(/\/api\/v1\/assets\/asset-[12]$/, route => {
    const asset = assets.find(item => route.request().url().endsWith(item.id))!
    return json(route, {...asset, relations:asset.id==='asset-1'?[{id:'relation-1',source_id:'asset-1',target_id:'annotation-1',status:'active',relation_type:'annotates'}]:[]})
  })
  const relationRequests:string[] = []
  await page.route(/\/api\/v1\/relations\?/, route => {
    relationRequests.push(route.request().url())
    return json(route, {items:[],total:0})
  })
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.getByRole('button', {name:/素材库/}).click()
  await page.locator('.asset-card').filter({hasText:'空关系.jpg'}).locator('.asset-preview').click()
  await expect(page.locator('.relation-mini')).toContainText('当前有效关系 0')
  await expect(page.locator('.relation-mini button')).toHaveCount(0)
  await page.locator('.detail-sheet-stage').click({position:{x:20,y:20}})
  await page.locator('.asset-card').filter({hasText:'同名素材.jpg'}).locator('.asset-preview').click()
  const relationSummary = page.locator('.relation-mini')
  const count = relationSummary.getByRole('button', {name:'查看 同名素材.jpg 的 1 条关联关系'})
  await expect(count).toBeVisible()
  await expect.poll(() => relationSummary.locator('p').evaluate(element => getComputedStyle(element).justifyContent)).toBe('flex-start')
  await count.click()
  await expect(page.getByRole('heading', {name:'关联关系',exact:true})).toBeVisible()
  await expect(page.getByPlaceholder('搜索素材名称或备注')).toHaveValue('同名素材.jpg')
  await expect(page.locator('.relation-history-filters select').nth(1)).toHaveValue('active')
  await expect.poll(() => relationRequests.at(-1) || '').toContain('asset_id=asset-1')
  await page.getByPlaceholder('搜索素材名称或备注').fill('其他名称')
  await page.locator('.relation-history-filters').getByRole('button', {name:'筛选'}).click()
  await expect.poll(() => relationRequests.at(-1) || '').toContain('q=%E5%85%B6%E4%BB%96%E5%90%8D%E7%A7%B0')
  expect(relationRequests.at(-1)).not.toContain('asset_id=')
})

test('手机宽度下任务状态和操作按钮保持在视口内', async ({ page }) => {
  await mockApi(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.getByRole('button', { name: /任务中心/ }).click()

  const download = page.getByRole('button', { name: '下载', exact: true })
  await expect(page.locator('.download-table .table-row:not(.head)>:nth-child(7)')).toHaveText('已完成')
  await expect(download).toBeVisible()
  const box = await download.boundingBox()
  expect(box).not.toBeNull()
  expect((box?.x || 0) + (box?.width || 0)).toBeLessThanOrEqual(390)
})

test('弹窗支持标准语义、自动聚焦、Esc 关闭并归还焦点', async ({ page }) => {
  await mockApi(page)
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.getByRole('button', { name: /素材库/ }).click()
  const trigger = page.getByRole('button', { name: '＋ 上传素材' })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '上传素材' })
  await expect(dialog).toBeVisible()
  await expect.poll(() => dialog.evaluate(element => element.contains(document.activeElement))).toBe(true)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()
})

test('关联关系支持数据集分页加载和独立重置', async ({ page }) => {
  await mockApi(page)
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.getByRole('button', { name: /关联关系/ }).click()
  await page.getByRole('button', { name: '数据集与模型', exact: true }).click()

  await expect(page.getByPlaceholder('搜索已发布数据集')).toHaveCount(0)
  const steps = page.locator('.relation-builder>article')
  const [firstStep, secondStep] = await Promise.all([steps.nth(0).boundingBox(), steps.nth(1).boundingBox()])
  expect(Math.abs((firstStep?.y || 0) - (secondStep?.y || 0))).toBeLessThan(3)

  await page.getByRole('button', { name: '数据集', exact: true }).click()
  const options = page.locator('.relation-select-options').first()
  await options.evaluate(element => { element.scrollTop = element.scrollHeight; element.dispatchEvent(new Event('scroll')) })
  await expect(page.getByRole('button', { name: '数据集 51', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '数据集 51', exact: true }).click()
  await expect(steps.nth(1).getByRole('button', { name: '重置', exact: true })).toBeVisible()
  await steps.nth(1).getByRole('button', { name: '重置', exact: true }).click()
  await expect(page.getByRole('button', { name: '数据集', exact: true })).toHaveText(/选择数据集/)

  await page.getByRole('button', { name: '选择模型', exact: true }).click()
  await page.getByRole('button', { name: /model\.pt/ }).click()
  await page.getByRole('button', { name: '完成选择', exact: true }).click()
  await expect(steps.nth(0).getByRole('button', { name: '重置', exact: true })).toBeVisible()
  await steps.nth(0).getByRole('button', { name: '重置', exact: true }).click()
  await expect(page.getByText('尚未选择模型')).toBeVisible()
})

test('上传同名文件时按类型展示覆盖和重命名选择', async ({ page }) => {
  await mockApi(page)
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.getByRole('button', { name: /素材库/ }).click()
  await expect(page.getByText('没有匹配的素材')).toBeVisible()
  await page.getByRole('combobox', { name: '界面' }).selectOption('command')
  await page.getByRole('button', { name: '＋ 上传素材' }).click()
  const uploadDialog = page.getByRole('heading', { name: '上传素材', exact: true }).locator('..')
  await expect(uploadDialog).toBeVisible()
  await expect.poll(() => uploadDialog.evaluate(element => ({
    overflowY: getComputedStyle(element).overflowY,
    overscroll: getComputedStyle(element).overscrollBehaviorY,
    backgroundLocked: getComputedStyle(document.documentElement).overflow,
  }))).toEqual({ overflowY: 'auto', overscroll: 'contain', backgroundLocked: 'hidden' })
  await uploadDialog.locator('input[type="file"]').setInputFiles({
    name: 'same.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from('image-content'),
  })
  await page.getByRole('button', { name: '开始上传' }).click()

  await expect(page.getByText('图片1 项')).toBeVisible()
  await expect(page.getByText('存在共1项同名或内容重复文件，请选择：')).toBeVisible()
  await expect(page.getByText('共1项文件')).toBeVisible()
  await expect(page.locator('.upload-conflict-items')).toHaveCount(0)
  await page.locator('.upload-conflict-group').click()
  await expect(page.locator('.upload-conflict-items')).toBeVisible()
  await page.getByRole('button', { name: /same.jpg/ }).click()
  await expect(page.locator('.detail-sheet').getByRole('heading', { name: 'same.jpg' })).toBeVisible()
  await expect.poll(() => page.locator('.detail-sheet').evaluate(element => ({
    overflowY: getComputedStyle(element).overflowY,
    overscroll: getComputedStyle(element).overscrollBehaviorY,
  }))).toEqual({ overflowY: 'auto', overscroll: 'contain' })
  await page.locator('.detail-sheet-stage').click({ position: { x: 20, y: 20 } })
  await expect(page.locator('.detail-sheet')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '覆盖原文件' })).toBeVisible()
  await expect(page.getByRole('button', { name: '重命名并上传' })).toBeVisible()
  await page.getByRole('button', { name: '覆盖原文件' }).click()
  await expect(page.getByText(/覆盖原文件会保留素材 ID 和关联关系/)).toBeVisible()
  await expect(page.getByLabel('素材使用影响')).toContainText('关联数据集：烟火数据集')
  await expect(page.getByLabel('素材使用影响')).toContainText('关联版本：烟火数据集 v1')
  await expect(page.getByLabel('素材使用影响')).toContainText('关联模型：检测模型')
  const cancelConfirm = page.locator('.confirm-dialog').getByRole('button', { name: '取消', exact: true })
  const acceptConfirm = page.getByRole('button', { name: '确定', exact: true })
  await expect(acceptConfirm).toBeVisible()
  await expect.poll(() => acceptConfirm.evaluate(element => getComputedStyle(element).backgroundColor)).toBe('rgb(110, 231, 183)')
  const [cancelBox, acceptBox] = await Promise.all([cancelConfirm.boundingBox(), acceptConfirm.boundingBox()])
  expect(cancelBox?.width).toBe(acceptBox?.width)
  expect(cancelBox?.height).toBe(acceptBox?.height)
  await acceptConfirm.click()
  await expect(page.locator('.confirm-dialog')).toHaveCount(0)
  await expect(page.getByText('正在上传 · 已处理 0 / 1 项')).toBeVisible()
  await expect(page.getByRole('button', { name: '暂停上传', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: '转入后台', exact: true }).click()
  await expect(page.locator('.upload-background-status')).toContainText('后台上传 0 / 1')
  await page.locator('.upload-background-status').click()
  await expect(uploadDialog).toBeVisible()
})

test('删除素材前展示数据集、历史版本和模型引用', async ({ page }) => {
  let deleteCalls = 0
  await mockApi(page, [{ id: 'old-image', name: 'same.jpg', type: 'image', size: 1024,
    status: 'ready', tags: {}, media: {}, created_at: '2026-10-02T01:00:00Z' }])
  await page.route('**/api/v1/assets/batch-delete', async route => {
    deleteCalls++
    expect(route.request().postDataJSON().confirm_linked).toBe(true)
    await json(route, { succeeded: ['old-image'], succeeded_count: 1, failed: [], failed_count: 0,
      details: [], details_truncated: false })
  })
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.getByRole('button', { name: /素材库/ }).click()
  await page.getByRole('group', { name: '选择素材范围' }).getByRole('button', { name: '✓ 当页' }).click()
  await page.locator('.batch-bar').getByRole('button', { name: '删除', exact: true }).click()
  const impact = page.getByLabel('素材使用影响')
  await expect(page.locator('.confirm-dialog')).toContainText('确定要删除1项吗？其中共1项存在关联关系。')
  await expect(impact).toContainText('使用影响：存在 1 项关联关系')
  await expect(impact).toContainText('关联数据集：烟火数据集')
  await expect(impact).toContainText('关联版本：烟火数据集 v1')
  await expect(impact).toContainText('关联模型：检测模型')
  await page.locator('.confirm-dialog').getByRole('button', { name: '确认删除' }).click()
  await expect(page.locator('.confirm-dialog')).toContainText('被删除素材的关联关系会一并清除，确认继续吗？')
  expect(deleteCalls).toBe(0)
  await page.locator('.confirm-dialog').getByRole('button', { name: '确认', exact: true }).click()
  await expect.poll(() => deleteCalls).toBe(1)
  await expect(page.locator('.confirm-dialog')).toHaveCount(0)
})

test('素材库表格模式隐藏卡片密度选项', async ({ page }) => {
  await mockApi(page)
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.getByRole('button', { name: /素材库/ }).click()
  await expect(page.getByRole('button', { name: '紧凑', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '舒适', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '表格', exact: true }).click()
  await expect(page.getByRole('button', { name: '紧凑', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '舒适', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '卡片', exact: true }).click()
  await expect(page.getByRole('button', { name: '紧凑', exact: true })).toBeVisible()
})

test('素材库高级筛选展示自定义标签值并保留手动输入', async ({ page }) => {
  const asset={id:'asset-1',name:'测试图片.jpg',type:'image',size:1024,status:'ready',tags:{},media:{},created_at:'2026-10-02T01:00:00Z'}
  await mockApi(page,[asset])
  await page.route('**/api/v1/tag-definitions',route=>json(route,{items:[{key:'defect',name:'缺陷类型',values:['漏件','错件'],free_input:true,color:'#2fa783'}]}))
  await page.addInitScript(value=>localStorage.setItem('cv-archive-session',JSON.stringify(value)),tokens)
  await page.goto('/')
  await page.locator('.sidebar nav').getByRole('button',{name:/素材库/}).click()
  await expect(page.locator('.filter-rule')).toHaveCount(0)
  await page.locator('.filters .advanced-head').getByRole('button',{name:'＋ 条件'}).click()
  const rule=page.locator('.filter-rule').first()
  await rule.getByRole('button',{name:'标签名称'}).click()
  await page.getByRole('listbox',{name:'标签名称'}).getByRole('option',{name:'缺陷类型'}).click()
  await rule.getByRole('button',{name:'标签值'}).click()
  const values=page.getByRole('listbox',{name:'标签值'})
  await expect(values.getByRole('option')).toHaveText(['漏件','错件','输入其他值…'])
  await values.getByRole('option',{name:'漏件'}).click()
  await expect(rule.getByRole('combobox',{name:'筛选条件'}).getByRole('option')).toHaveText(['包含','不包含'])
  const selectedRequest=page.waitForRequest(request=>request.url().includes('/api/v1/assets?')&&new URL(request.url()).searchParams.getAll('tag').includes('defect:contains:漏件'))
  await page.getByRole('button',{name:'应用筛选'}).click()
  await selectedRequest
  await rule.getByRole('button',{name:'标签值'}).click()
  await page.getByRole('listbox',{name:'标签值'}).getByRole('option',{name:'输入其他值…'}).click()
  await expect(rule.getByRole('textbox',{name:'标签值'})).toBeVisible()
  await rule.getByRole('textbox',{name:'标签值'}).fill('自定义缺陷')
  const manualRequest=page.waitForRequest(request=>request.url().includes('/api/v1/assets?')&&new URL(request.url()).searchParams.getAll('tag').includes('defect:textContains:自定义缺陷'))
  await page.getByRole('button',{name:'应用筛选'}).click()
  await manualRequest
  await rule.getByRole('button',{name:'选标签值'}).click()
  await expect(rule.getByRole('button',{name:'标签值'})).toBeVisible()
})

test('添加素材高级筛选通过自绘菜单按完整标签值提交', async ({ page }) => {
  const rows = ['未出脚','出脚'].map((value,index)=>({id:`asset-${index}`,name:`${value}.jpg`,type:'image',size:100,tags:{scene:[value]},created_at:'2026-10-02T01:00:00Z'}))
  await mockApi(page,rows)
  await page.route('**/api/v1/tag-definitions',route=>json(route,{items:[{key:'scene',name:'场景',values:['未出脚','出脚'],color:'#2fa783'}]}))
  const dataset={id:'dataset-1',name:'测试数据集',status:'待整理',member_count:0,total_size:0,classification_rule:'standard',counts:{},projects:['测试项目']}
  await page.route('**/api/v1/datasets**',route=>{
    const path=new URL(route.request().url()).pathname
    if(path.endsWith('/creators'))return json(route,{items:[]})
    if(path.endsWith('/members/status'))return json(route,{existing_ids:[]})
    if(path.endsWith('/members')||path.endsWith('/versions')||path.endsWith('/models')||path.endsWith('/tag-distribution'))return json(route,{items:[],total:0})
    if(path.endsWith('/split-stats'))return json(route,{image_count:0,counts:{unassigned:0,train:0,val:0,test:0}})
    if(path.endsWith('/datasets'))return json(route,{items:[dataset],total:1})
    return json(route,dataset)
  })
  await page.route(/\/api\/v1\/datasets\/dataset-1\/members\/status$/,route=>json(route,{existing_ids:[]}))
  await page.addInitScript(value=>localStorage.setItem('cv-archive-session',JSON.stringify(value)),tokens)
  await page.goto('/')
  await page.locator('.sidebar nav').getByRole('button',{name:/数据集/}).click()
  await page.locator('.dataset-table').getByRole('button',{name:/测试数据集/}).click()
  await page.getByRole('button',{name:'数据管理'}).click()
  await page.getByRole('button',{name:'＋ 添加素材'}).click()
  const picker=page.locator('.advanced-member-picker')
  await picker.getByRole('button',{name:'＋ 条件'}).click()
  await expect(picker.locator('.candidate-rules>div')).toHaveCount(1)
  await picker.getByRole('button',{name:'标签名称'}).click()
  await page.getByRole('listbox',{name:'标签名称'}).getByRole('option',{name:'场景'}).click()
  await picker.getByRole('button',{name:'标签值'}).click()
  await page.getByRole('listbox',{name:'标签值'}).getByRole('option',{name:'出脚',exact:true}).click()
  await expect(picker.getByRole('combobox',{name:'筛选条件'}).getByRole('option')).toHaveText(['包含','不包含'])
  const request=page.waitForRequest(value=>value.url().includes('/api/v1/assets?')&&new URL(value.url()).searchParams.getAll('tag').includes('scene:contains:出脚'))
  await picker.getByRole('button',{name:'应用筛选'}).click()
  await request
})

test('添加素材可排除当前数据集成员并保持分页与全部选择一致', async ({ page }) => {
  await mockApi(page)
  const dataset={id:'dataset-picker',name:'候选筛选数据集',status:'待整理',projects:['测试项目'],member_count:1,counts:{image:1}}
  const all=[{id:'existing',name:'已加入.jpg',type:'image',size:1,tags:{}},{id:'fresh-1',name:'待加入一.jpg',type:'image',size:1,tags:{}},{id:'fresh-2',name:'待加入二.jpg',type:'image',size:1,tags:{}}]
  let selectedBody:any=null
  await page.route(/\/api\/v1\/datasets(?:\/.*)?(?:\?.*)?$/,route=>{
    const path=new URL(route.request().url()).pathname
    if(path.endsWith('/creators'))return json(route,{items:[]})
    if(path.endsWith('/members/status'))return json(route,{existing_ids:['existing']})
    if(path.endsWith('/members')||path.endsWith('/versions')||path.endsWith('/models')||path.endsWith('/tag-distribution'))return json(route,{items:[],total:0})
    if(path.endsWith('/split-stats'))return json(route,{image_count:0,counts:{unassigned:0,train:0,val:0,test:0}})
    if(path.endsWith('/datasets'))return json(route,{items:[dataset],total:1})
    return json(route,dataset)
  })
  await page.route('**/api/v1/assets/selection-sets',route=>{selectedBody=route.request().postDataJSON();return json(route,{selection_id:'selection-1',total:2},201)})
  await page.route(/\/api\/v1\/assets\?.*$/,route=>{
    const params=new URL(route.request().url()).searchParams
    const outside=params.get('exclude_dataset_id')==='dataset-picker'
    if (outside) {
      expect(params.get('compact')).toBe('true')
      expect(params.get('page_size')).toBe('20')
    }
    const rows=outside?all.slice(1):all
    return json(route,{items:rows,total:rows.length})
  })
  await page.addInitScript(value=>localStorage.setItem('cv-archive-session',JSON.stringify(value)),tokens)
  await page.goto('/')
  await page.locator('.sidebar nav').getByRole('button',{name:/数据集/}).click()
  await page.locator('.dataset-table').getByRole('button',{name:/候选筛选数据集/}).click()
  await page.getByRole('button',{name:'数据管理'}).click()
  await page.getByRole('button',{name:'＋ 添加素材'}).click()
  const picker=page.locator('.advanced-member-picker')
  const scope=picker.getByRole('combobox',{name:'添加素材显示范围'})
  await expect(scope).toHaveValue('all')
  await expect(picker.locator('.candidate-list>button')).toHaveCount(3)
  await scope.selectOption('outside')
  await expect(picker.locator('.candidate-list>button')).toHaveCount(2)
  await expect(picker.locator('.candidate-list')).not.toContainText('已加入.jpg')
  await expect(picker.locator('.candidate-footer')).toContainText('全部 2 项')
  await picker.locator('.candidate-selection-tools').getByRole('button',{name:'全部'}).click()
  await expect.poll(()=>selectedBody?.exclude_dataset_id).toBe('dataset-picker')
  await scope.selectOption('all')
  await expect(picker.locator('.candidate-list>button')).toHaveCount(3)
  await expect(picker.locator('.candidate-footer')).toContainText('已选 0 项')
})

test('批量添加标签读取最新标签值且只能选择已有值', async ({ page }) => {
  const asset = { id: 'asset-1', name: '测试图片.jpg', type: 'image', size: 1024, status: 'ready', tags: {}, media: {}, created_at: '2026-10-02T01:00:00Z' }
  await mockApi(page, [asset])
  let values = ['旧标签值']
  let tagLoads = 0
  let submitted = 0
  await page.route('**/api/v1/tag-definitions', route => {
    tagLoads++
    return json(route, { items: [{ key: 'scene', name: '场景', values, free_input: true }] })
  })
  await page.route('**/api/v1/assets/batch-tags', route => { submitted++; return json(route, { succeeded: ['asset-1'], failed: [] }) })
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.getByRole('button', { name: /素材库/ }).click()
  await page.getByLabel('选择 测试图片.jpg').click()
  values = ['新标签值']
  const previousLoads = tagLoads
  await page.locator('.batch-bar').getByRole('button', { name: '添加标签' }).click()
  const dialog = page.locator('.compact-dialog').filter({ hasText: '为 1 项素材添加标签' })
  await expect.poll(() => tagLoads).toBeGreaterThan(previousLoads)
  await dialog.getByRole('button', { name: '标签值', exact:true }).click()
  await expect(page.getByRole('listbox', {name:'标签值'}).getByRole('option', {name:'新标签值'})).toBeVisible()
  await expect(page.getByRole('listbox', {name:'标签值'}).getByRole('option', {name:'旧标签值'})).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: '输入自定义值' })).toHaveCount(0)
  await expect(dialog.locator('input[placeholder="请输入标签值"]')).toHaveCount(0)
  await page.getByRole('listbox', {name:'标签值'}).getByRole('option', {name:'新标签值'}).click()
  await expect(dialog.getByRole('button', { name: '添加标签' })).toBeEnabled()
  values = ['更新后的值']
  await dialog.getByRole('button', { name: '添加标签' }).click()
  await expect(page.getByText('标签值已变化，请重新选择')).toBeVisible()
  expect(submitted).toBe(0)
  values = []
  await dialog.getByRole('button', { name: '取消' }).click()
  await page.locator('.batch-bar').getByRole('button', { name: '添加标签' }).click()
  await dialog.getByRole('button', {name:'标签值',exact:true}).click()
  await expect(page.getByRole('listbox', {name:'标签值'}).getByRole('option', {name:'<新建标签值>'})).toBeVisible()
  await expect(dialog.getByRole('button', { name: '添加标签' })).toBeDisabled()
})

test('大量标签值只渲染可见菜单项且仍可搜索末尾值', async ({ page }) => {
  const asset = { id: 'asset-1', name: '测试图片.jpg', type: 'image', size: 1024, status: 'ready', tags: {}, media: {}, created_at: '2026-10-02T01:00:00Z' }
  await mockApi(page, [asset])
  await page.route('**/api/v1/tag-definitions', route => json(route, { items: [{ key: 'scene', name: '场景', values: Array.from({length: 2000}, (_, index) => `值${index}`), free_input: false }] }))
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.locator('.sidebar nav').getByRole('button', { name: /素材库/ }).click()
  await page.getByLabel('选择 测试图片.jpg').click()
  await page.locator('.batch-bar').getByRole('button', { name: '添加标签' }).click()
  const dialog = page.locator('.compact-dialog').filter({ hasText: '为 1 项素材添加标签' })
  await dialog.getByRole('button', { name: '标签值', exact: true }).click()
  const list = page.getByRole('listbox', { name: '标签值' })
  await expect(list.getByRole('option')).toHaveCount(12)
  await page.getByRole('textbox', { name: '搜索标签值' }).fill('值1999')
  await list.getByRole('option', { name: '值1999' }).click()
  await expect(dialog.getByRole('button', { name: '标签值', exact: true })).toContainText('值1999')
})

test('素材添加标签两个下拉框样式一致并可新增唯一标签值', async ({ page }) => {
  const asset = { id: 'asset-1', name: '测试图片.jpg', type: 'image', size: 1024, status: 'ready', tags: {}, media: {}, created_at: '2026-10-02T01:00:00Z' }
  await mockApi(page, [asset])
  const values = ['漏件']
  let created = 0
  let applied = 0
  await page.route('**/api/v1/tag-definitions', route => json(route, { items: [
    { key: 'scene', name: '场景', color: '#64748b', values: ['室内'] },
    { key: 'defect', name: '缺陷类型', color: '#2fa783', values },
  ] }))
  await page.route('**/api/v1/tag-definitions/defect/values', async route => {
    created++
    values.push(route.request().postDataJSON().value)
    return json(route, { key: 'defect', values }, 201)
  })
  await page.route('**/api/v1/assets/batch-tags', route => { applied++; return json(route, { succeeded: ['asset-1'], failed: [] }) })
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.getByRole('button', { name: /素材库/ }).click()
  await page.getByLabel('选择 测试图片.jpg').click()
  await page.locator('.batch-bar').getByRole('button', { name: '添加标签' }).click()
  const dialog = page.locator('.batch-tag-dialog')
  const selectors=dialog.locator('.tag-option-trigger')
  await expect(selectors).toHaveCount(2)
  const geometry=await selectors.evaluateAll(elements => elements.map(element => {
    const rect=element.getBoundingClientRect()
    const style=getComputedStyle(element)
    return {width:rect.width,height:rect.height,fontSize:style.fontSize,borderRadius:style.borderRadius}
  }))
  expect(geometry[0]).toEqual(geometry[1])
  await dialog.getByRole('button', {name:'标签',exact:true}).click()
  await expect(page.getByRole('listbox', {name:'标签'}).getByRole('option', {name:'缺陷类型'}).locator('.tag-option-dot')).toHaveCSS('background-color','rgb(47, 167, 131)')
  await page.getByRole('listbox', {name:'标签'}).getByRole('option', {name:'缺陷类型'}).click()
  await dialog.getByRole('button', {name:'标签值',exact:true}).click()
  await page.getByRole('listbox', {name:'标签值'}).getByRole('option', {name:'<新建标签值>'}).click()
  await dialog.getByLabel('新标签值').fill(' 漏件 ')
  await expect(dialog.getByText('标签值已存在，请选择已有标签值')).toBeVisible()
  await expect(dialog.getByRole('button', { name: '添加标签' })).toBeDisabled()
  await dialog.getByLabel('新标签值').fill('错件')
  await dialog.getByRole('button', { name: '添加标签' }).click()
  await expect.poll(() => created).toBe(1)
  await expect.poll(() => applied).toBe(1)
  expect(values).toEqual(['漏件', '错件'])
})

test('已有标签值与新建选项内部标记相同仍可正常添加', async ({ page }) => {
  const asset = {id:'asset-1',name:'测试图片.jpg',type:'image',size:1024,status:'ready',tags:{},media:{},created_at:'2026-10-02T01:00:00Z'}
  await mockApi(page,[asset])
  let appliedValue = ''
  let created = 0
  await page.route('**/api/v1/tag-definitions', route => json(route,{items:[{key:'defect',name:'缺陷类型',color:'#2fa783',values:['__new__']}]}))
  await page.route('**/api/v1/tag-definitions/defect/values', route => {created++;return json(route,{key:'defect',values:['__new__']},201)})
  await page.route('**/api/v1/assets/batch-tags', route => {appliedValue=route.request().postDataJSON().set_tags.defect;return json(route,{succeeded:['asset-1'],failed:[]})})
  await page.addInitScript(value => localStorage.setItem('cv-archive-session',JSON.stringify(value)),tokens)
  await page.goto('/')
  await page.getByRole('button',{name:/素材库/}).click()
  await page.getByLabel('选择 测试图片.jpg').click()
  await page.locator('.batch-bar').getByRole('button',{name:'添加标签'}).click()
  const dialog=page.locator('.batch-tag-dialog')
  await dialog.getByRole('button',{name:'标签',exact:true}).click()
  await page.getByRole('listbox',{name:'标签'}).getByRole('option',{name:'缺陷类型'}).click()
  await dialog.getByRole('button',{name:'标签值',exact:true}).click()
  await page.getByRole('listbox',{name:'标签值'}).getByRole('option',{name:'__new__'}).click()
  await expect(dialog.getByLabel('新标签值')).toHaveCount(0)
  await dialog.getByRole('button',{name:'添加标签'}).click()
  await expect.poll(() => appliedValue).toBe('__new__')
  expect(created).toBe(0)
})

test('窄屏标签弹窗中的两个选择框保持在弹窗边界内', async ({ page }) => {
  await page.setViewportSize({width:390,height:680})
  await mockApi(page,[{id:'asset-1',name:'测试图片.jpg',type:'image',size:1024,status:'ready',tags:{},media:{},created_at:'2026-10-02T01:00:00Z'}])
  await page.route('**/api/v1/tag-definitions', route => json(route, {items:Array.from({length:12},(_,i)=>({key:`scene_${i}`,name:`场景 ${i}`,values:['室内'],color:'#64748b'}))}))
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.getByRole('button', {name:/素材库/}).click()
  await page.getByLabel('选择 测试图片.jpg').click()
  await page.locator('.batch-bar').getByRole('button', {name:'添加标签'}).click()
  const dialog=page.locator('.batch-tag-dialog')
  const bounds=await dialog.evaluate(element => {
    const outer=element.getBoundingClientRect()
    const selects=[...element.querySelectorAll('.tag-option-trigger')].map(item=>item.getBoundingClientRect())
    return {outer:{left:outer.left,right:outer.right,top:outer.top,bottom:outer.bottom},selects:selects.map(item=>({left:item.left,right:item.right,top:item.top,bottom:item.bottom}))}
  })
  expect(bounds.selects).toHaveLength(2)
  for (const select of bounds.selects) {
    expect(select.left).toBeGreaterThanOrEqual(bounds.outer.left)
    expect(select.right).toBeLessThanOrEqual(bounds.outer.right)
    expect(select.bottom).toBeLessThanOrEqual(bounds.outer.bottom)
  }
  await dialog.getByRole('button', {name:'标签',exact:true}).click()
  const popup=page.getByRole('listbox',{name:'标签'})
  await expect(popup).toBeVisible()
  const colors=await page.evaluate(() => ({popup:getComputedStyle(document.querySelector('.tag-option-popup')!).backgroundColor,dialog:getComputedStyle(document.querySelector('.batch-tag-dialog')!).backgroundColor}))
  expect(colors.popup).toBe(colors.dialog)
  const popupBounds=await popup.boundingBox()
  expect(popupBounds).not.toBeNull()
  expect(popupBounds!.y + popupBounds!.height).toBeLessThanOrEqual(680)
  expect(popupBounds!.y + popupBounds!.height).toBeGreaterThan(bounds.outer.bottom)
  await page.getByLabel('搜索标签').fill('场景 11')
  await popup.getByRole('option', {name:'场景 11'}).click()
  await expect(dialog.getByRole('button', {name:'标签',exact:true})).toContainText('场景 11')
  await dialog.getByRole('button', {name:'标签值',exact:true}).click()
  await expect(page.getByRole('listbox',{name:'标签值'}).getByRole('option',{name:'室内'})).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('listbox',{name:'标签值'})).toHaveCount(0)
  await expect(dialog).toBeVisible()
})

test('标签字段新建和编辑时阻止重复标签值', async ({ page }) => {
  await mockApi(page)
  let values = ['漏件']
  let saved = 0
  await page.route('**/api/v1/tag-definitions', route => json(route, { items: [{key:'defect',name:'缺陷类型',values,color:'#2fa783'}] }))
  await page.route('**/api/v1/tag-definitions/defect', route => {
    saved++
    values=route.request().postDataJSON().values
    return json(route,{key:'defect',name:'缺陷类型',values,color:'#2fa783'})
  })
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.getByRole('button', {name:'标签管理'}).click()
  await page.locator('.tag-admin').getByRole('button', {name:'修改'}).click()
  const dialog=page.locator('.tag-dialog').filter({hasText:'修改标签字段'})
  await dialog.getByRole('button', {name:'新增'}).click()
  await dialog.getByPlaceholder('请输入标签值').last().fill(' 漏件 ')
  await expect(dialog.getByText('标签值不能重复')).toBeVisible()
  await expect(dialog.getByRole('button', {name:'保存标签'})).toBeDisabled()
  expect(saved).toBe(0)
  await dialog.getByPlaceholder('请输入标签值').last().fill('错件')
  await dialog.getByRole('button', {name:'保存标签'}).click()
  await expect.poll(() => saved).toBe(1)
  expect(values).toEqual(['漏件','错件'])
})

test('无关联素材只需一次删除确认且不显示无关素材明细', async ({ page }) => {
  let deleteCalls = 0
  await mockApi(page, [{ id: 'free-image', name: '未关联.jpg', type: 'image', size: 1024,
    status: 'ready', tags: {}, media: {}, created_at: '2026-10-02T01:00:00Z' }])
  await page.route('**/api/v1/assets/usage-impact', route => json(route, {
    total: 1, affected_count: 0, details_truncated: false, items: [],
  }))
  await page.route('**/api/v1/assets/batch-delete', async route => {
    deleteCalls++
    expect(route.request().postDataJSON().confirm_linked).toBe(false)
    await json(route, { succeeded: ['free-image'], succeeded_count: 1, failed: [], failed_count: 0,
      details: [], details_truncated: false })
  })
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.getByRole('button', { name: /素材库/ }).click()
  await page.getByRole('group', { name: '选择素材范围' }).getByRole('button', { name: '✓ 当页' }).click()
  await page.locator('.batch-bar').getByRole('button', { name: '删除', exact: true }).click()
  await expect(page.getByLabel('素材使用影响')).toContainText('存在 0 项关联关系')
  await expect(page.locator('.usage-impact-list article')).toHaveCount(0)
  await page.locator('.confirm-dialog').getByRole('button', { name: '确认删除' }).click()
  await expect.poll(() => deleteCalls).toBe(1)
  await expect(page.locator('.confirm-dialog')).toHaveCount(0)
})
test('普通写入角色不显示破坏性操作', async ({ page }) => {
  const assetRows = [{
    id: 'asset-1', name: '普通素材.jpg', type: 'image', size: 1024,
    status: 'ready', tags: {}, media: {}, created_at: '2026-10-02T01:00:00Z',
  }]
  const annotatorTokens = {
    ...tokens,
    user: { id: 'annotator', username: 'annotator', roles: ['annotator'] },
  }
  await mockApi(page, assetRows, assetRows.length, annotatorTokens)
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), annotatorTokens)
  await page.goto('/')
  await page.getByRole('button', { name: /素材库/ }).click()

  await expect(page.locator('.profile small')).toHaveText('标注员')
  await page.getByLabel('选择 普通素材.jpg').click()
  await expect(page.locator('.batch-bar').getByRole('button', { name: '删除', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /回收站/ })).toHaveCount(0)
  await page.getByRole('button', { name: '＋ 上传素材' }).click()
  await page.locator('input[type="file"]').setInputFiles({
    name: 'same.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('image-content'),
  })
  await page.getByRole('button', { name: '开始上传' }).click()
  await expect(page.getByRole('button', { name: '覆盖原文件', exact: true })).toHaveCount(0)
  await expect(page.getByText('当前角色不能覆盖原文件，请使用重命名并上传。')).toBeVisible()
})

test('系统管理可以查看并筛选系统日志', async ({ page }) => {
  await mockApi(page)
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')

  await page.getByRole('button', { name: /系统日志/ }).click()
  await expect(page.getByRole('heading', { name: '系统日志' })).toBeVisible()
  await expect(page.getByRole('button', { name: '导出 CSV' })).toBeVisible()
  await expect(page.getByText('查看系统内的重要操作记录和请求编号。')).toHaveCount(0)
  await expect(page.locator('.audit-log-table').getByText('修改用户')).toBeVisible()
  await expect(page.locator('.audit-log-table').getByText('用户：测试用户')).toBeVisible()
  await expect(page.locator('.audit-log-table').getByText(/状态：正常/)).toBeVisible()
  await expect(page.getByText('request-1')).toBeVisible()
  await page.locator('.audit-log-table').getByRole('button', { name: '详情', exact: true }).click()
  const detail = page.locator('.audit-detail-sheet')
  await expect(detail.getByRole('heading', { name: '修改用户' })).toBeVisible()
  await expect(detail.getByText('状态', { exact: true })).toBeVisible()
  await expect(detail.getByText('正常', { exact: true })).toBeVisible()
  await expect(detail.getByText('角色', { exact: true })).toBeVisible()
  await expect(detail.getByText('只读访客', { exact: true })).toBeVisible()
  await expect(detail.getByText('成功（200）')).toBeVisible()
  await expect(detail.getByText('127.0.0.1')).toBeVisible()
  await page.locator('.audit-detail-stage').click({ position: { x: 20, y: 20 } })
  await expect(detail).toHaveCount(0)
  await page.getByPlaceholder('搜索用户、对象、操作或请求 ID').fill('admin')
  await page.getByRole('button', { name: '筛选', exact: true }).click()
  await expect(page.getByText('当前页')).toContainText('当前页 1 项')
})

test('系统日志页面翻页、筛选与导出使用相同条件', async ({ page }) => {
  const requestedPages: number[] = []
  const requestedQueries: string[] = []
  let exportedQuery = ''
  let exportedUrl = ''
  await mockApi(page)
  await page.route(/\/api\/v1\/audit-logs(?:\/export)?(?:\?.*)?$/, async route => {
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('/export')) {
      exportedUrl = url.href
      exportedQuery = url.searchParams.get('q') || ''
      return route.fulfill({ status: 200, contentType: 'text/csv', body: '时间,操作\n' })
    }
    const number = Number(url.searchParams.get('page') || 1)
    requestedPages.push(number)
    requestedQueries.push(url.searchParams.get('q') || '')
    return json(route, { items: [{ id: `log-${number}`, action: 'user.updated', object_type: 'user', object_name: `用户${number}`, actor_username: 'admin', request_id: `request-${number}`, created_at: '2026-10-08T01:00:00Z' }], total: 51 })
  })
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.getByRole('button', { name: /系统日志/ }).click()
  await page.locator('.audit-log-shell').getByRole('button', { name: '›' }).click()
  await expect(page.locator('.audit-log-table')).toContainText('用户2')
  expect(requestedPages).toContain(2)
  await page.getByPlaceholder('搜索用户、对象、操作或请求 ID').fill('admin')
  await page.locator('.audit-log-filters').getByRole('button', { name: '筛选' }).click()
  await expect(page.locator('.audit-log-shell .pagination')).toContainText('第 1 / 2 页')
  expect(requestedQueries).toContain('admin')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 CSV' }).click()
  await download
  expect(exportedQuery, exportedUrl).toBe('admin')
})

test('自定义用户的菜单权限和操作权限支持全选与取消选择', async ({ page }) => {
  await mockApi(page)
  await page.setViewportSize({ width: 1100, height: 600 })
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')

  await page.getByRole('button', { name: /用户管理/ }).click()
  await page.getByRole('button', { name: '＋ 新增用户', exact: true }).click()
  const userDialog = page.getByRole('heading', { name: '新增用户', exact: true }).locator('..')
  await userDialog.getByLabel('角色').selectOption('custom')

  const permissions = userDialog.getByRole('group', { name: '菜单与操作权限' })
  const bulk = permissions.locator('.permission-bulk-toolbar')
  await permissions.locator('.permission-menu-title').filter({ hasText: '素材库' }).click()
  await expect(permissions.locator('.permission-menu-group').filter({ hasText: '素材库' }).locator('.permission-menu-actions').getByLabel('有权限')).toHaveCount(4)
  await expect(permissions.getByText('上传素材', { exact: true })).toBeVisible()
  await expect.poll(() => permissions.locator('.permission-groups-list').evaluate(element => getComputedStyle(element).overflowY)).toBe('auto')
  await expect.poll(() => userDialog.evaluate(element => getComputedStyle(element).overflowY)).toBe('hidden')
  await permissions.locator('.permission-menu-title').filter({ hasText: '素材库' }).click()
  await bulk.getByRole('button', { name: '全选', exact: true }).click()
  await expect(permissions.locator('.permission-menu-title').getByLabel('有权限')).toHaveCount(13)
  await expect(permissions.locator('.permission-menu-actions').getByLabel('有权限')).toHaveCount(19)
  await bulk.getByRole('button', { name: '取消全选', exact: true }).click()
  await expect(permissions.locator('.permission-menu-title').getByLabel('有权限')).toHaveCount(0)
  await expect(permissions.locator('.permission-menu-actions').getByLabel('有权限')).toHaveCount(0)
})

test('用户表单在提交前拦截接口不接受的用户名', async ({ page }) => {
  await mockApi(page)
  let creates = 0
  await page.route('**/api/v1/users', route => {
    if (route.request().method() === 'POST') {
      creates += 1
      return json(route, {id:'user-test', username:route.request().postDataJSON().username}, 201)
    }
    return json(route, {items:[]})
  })
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.getByRole('button', {name:/用户管理/}).click()
  await page.getByRole('button', {name:'＋ 新增用户', exact:true}).click()
  const dialog = page.locator('.user-dialog')
  await dialog.getByLabel('用户名').fill('中文用户')
  await dialog.getByLabel('初始密码').fill('password123')
  await dialog.getByRole('button', {name:'创建用户'}).click()
  expect(creates).toBe(0)
  await expect(dialog).toBeVisible()
  await dialog.getByLabel('用户名').fill('user_01')
  await dialog.getByRole('button', {name:'创建用户'}).click()
  await expect.poll(() => creates).toBe(1)
})

test('全局搜索可以打开素材结果', async ({ page }) => {
  await mockApi(page)
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')

  await page.getByRole('combobox', { name: '全局搜索' }).fill('示例')
  await expect(page.locator('.global-search-results')).toContainText('示例素材.jpg')
  await expect(page.locator('.global-search-results')).toContainText('共 12 项')
  await page.getByRole('combobox', { name: '全局搜索' }).press('Enter')
  await expect(page.getByRole('heading', { name: '素材库' })).toBeVisible()
})

test('角色权限变更展示完整影响预览', async ({ page }) => {
  await mockApi(page)
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.getByRole('button', { name: /角色管理/ }).click()
  const roleRow = page.locator('.role-management-table .table-row').filter({ hasText: '质检角色' })
  await roleRow.getByRole('button', { name: '编辑' }).click()
  const editor = page.getByRole('heading', { name: '编辑角色' }).locator('..')
  await editor.locator('.permission-menu-title').filter({ hasText: '数据集管理' }).click()
  await editor.getByRole('button', { name: '保存角色' }).click()

  const preview = page.getByRole('heading', { name: '确认更新角色权限' }).locator('../..')
  await expect(preview).toContainText('2受影响用户')
  await expect(preview).toContainText('菜单 · 数据集管理')
  await expect(preview).toContainText('操作 · 创建编辑数据集')
  await expect(preview).toContainText('操作 · 编辑素材')
  await expect(preview).toContainText('zhangsan')
  await expect(preview).toContainText('lisi')
})

test('素材库筛选和表格列设置会按用户持久保存', async ({ page }) => {
  const assetRows = [{ id: 'asset-1', name: '持久化素材.jpg', type: 'image', size: 2048, status: 'ready', tags: {}, media: {}, created_at: '2026-10-09T01:00:00Z' }]
  await mockApi(page, assetRows)
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')
  await page.getByRole('button', { name: /素材库/ }).click()

  await page.getByRole('button', { name: '表格', exact: true }).click()
  await page.getByRole('button', { name: '列设置', exact: true }).click()
  const dialog = page.getByRole('heading', { name: '素材库列设置' }).locator('..')
  await dialog.getByRole('button', { name: /备注/ }).click()
  await dialog.getByRole('button', { name: '完成' }).click()
  await page.reload()
  await page.getByRole('button', { name: /素材库/ }).click()

  await expect(page.locator('.asset-custom-table')).toBeVisible()
  await expect(page.locator('.asset-custom-row.head')).toContainText('备注')
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('cv-archive-library:admin') || '{}').libraryView)).toBe('table')
})

test('角色管理锁定管理员并提示绑定用户不可删除', async ({ page }) => {
  await mockApi(page)
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), tokens)
  await page.goto('/')

  await page.getByRole('button', { name: /角色管理/ }).click()
  await expect(page.getByRole('heading', { name: '角色管理' })).toBeVisible()
  const adminRole = page.locator('.role-management-table .table-row:not(.head)').filter({ has: page.locator('b', { hasText: /^管理员$/ }) })
  await expect(adminRole.getByRole('button')).toHaveCount(0)
  const customRole = page.locator('.role-management-table .table-row').filter({ hasText: '质检角色' })
  await customRole.getByRole('button', { name: '删除' }).click()
  await page.locator('.confirm-dialog').getByRole('button', { name: '确认删除' }).click()
  await expect(page.getByText('已有用户zhangsan绑定该角色，不可删除')).toBeVisible()
})

test('只有角色菜单但无管理角色权限时隐藏全部角色操作按钮', async ({ page }) => {
  const readOnlyRoleTokens = {
    ...tokens,
    user: { id: 'role-viewer', username: 'role-viewer', roles: ['custom'], menu_permissions: ['roles'], action_permissions: [] },
  } as any
  await mockApi(page, [], 0, readOnlyRoleTokens)
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), readOnlyRoleTokens)
  await page.goto('/')

  await expect(page.getByRole('button', { name: /角色管理/ })).toBeVisible()
  await page.getByRole('button', { name: /角色管理/ }).click()
  await expect(page.getByRole('heading', { name: '角色管理' })).toBeVisible()
  await expect(page.getByRole('button', { name: '＋ 新建角色', exact: true })).toHaveCount(0)
  await expect(page.locator('.role-management-table').getByRole('button', { name: '编辑', exact: true })).toHaveCount(0)
  await expect(page.locator('.role-management-table').getByRole('button', { name: '删除', exact: true })).toHaveCount(0)
})

test('只有用户菜单但无管理用户权限时隐藏全部用户操作按钮', async ({ page }) => {
  const readOnlyUserTokens = {
    ...tokens,
    user: { id: 'user-viewer', username: 'user-viewer', roles: ['custom'], menu_permissions: ['admin'], action_permissions: [] },
  } as any
  await mockApi(page, [], 0, readOnlyUserTokens)
  await page.route('**/api/v1/users', route => json(route, { items: [{ id: 'user-1', username: '普通用户', roles: ['viewer'], status: 'active' }] }))
  await page.addInitScript(value => localStorage.setItem('cv-archive-session', JSON.stringify(value)), readOnlyUserTokens)
  await page.goto('/')

  await page.getByRole('button', { name: /用户管理/ }).click()
  await expect(page.getByRole('heading', { name: '用户管理' })).toBeVisible()
  await expect(page.getByRole('button', { name: '＋ 新增用户', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '按角色新增', exact: true })).toHaveCount(0)
  await expect(page.locator('.admin-users').getByRole('button', { name: '编辑', exact: true })).toHaveCount(0)
  await expect(page.locator('.admin-users').getByRole('button', { name: '删除', exact: true })).toHaveCount(0)
})

test('素材库当页与全部分别选择当前页和全部筛选结果', async ({ page }) => {
  const rows=Array.from({length:21},(_,index)=>({id:`asset-${index+1}`,name:`图片 ${index+1}.jpg`,type:'image',size:10,status:'ready',tags:{},media:{},created_at:'2026-10-02T01:00:00Z'}))
  await mockApi(page,rows.slice(0,20),21)
  let selectionRequest:any=null
  await page.route(/\/api\/v1\/assets(?:\?|$)/,route=>{
    const params=new URL(route.request().url()).searchParams
    const pageNumber=Number(params.get('page')||1)
    return json(route,{items:rows.slice((pageNumber-1)*20,pageNumber*20),total:21,next_cursor:null})
  })
  await page.route(/\/api\/v1\/assets\/selection-sets(?:\?|$)/,route=>{
    selectionRequest=route.request().postDataJSON()
    return json(route,{selection_id:'selection-all',total:21},201)
  })
  await page.addInitScript(value=>localStorage.setItem('cv-archive-session',JSON.stringify(value)),tokens)
  await page.goto('/')
  await page.locator('.sidebar nav').getByRole('button',{name:/素材库/}).click()
  await page.locator('.pagination select').selectOption('20')
  const pair=page.getByRole('group',{name:'选择素材范围'})
  await expect(pair.getByRole('button',{name:'✓ 当页'})).toBeVisible()
  await expect(pair.getByRole('button',{name:'全部'})).toBeVisible()
  await pair.getByRole('button',{name:'✓ 当页'}).click()
  await expect(page.locator('.batch-bar')).toContainText('已选 20 项')
  await page.locator('.pagination').getByRole('button',{name:'›'}).click()
  await expect(page.getByLabel('选择 图片 21.jpg')).toBeVisible()
  await expect(page.locator('.batch-bar')).toContainText('已选 20 项')
  await pair.getByRole('button',{name:'全部'}).click()
  await expect(page.locator('.batch-bar')).toContainText('已选 21 项')
  expect(selectionRequest).toMatchObject({q:'',no_tags:false,asset_type:[]})
})

test('数据集当页与全部跨页选择并保留图片类型', async ({ page }) => {
  await mockApi(page)
  const dataset={id:'dataset-1',name:'权限测试数据集',status:'待整理',member_count:201,total_size:201,classification_rule:'standard',counts:{image:201},projects:['测试项目']}
  const rows=Array.from({length:201},(_,index)=>({id:`image-${index+1}`,name:`图片 ${index+1}.jpg`,type:'image',size:1,dataset_split:'unassigned',has_annotation:false}))
  const requestedPages:number[]=[]
  await page.route('**/api/v1/datasets**',route=>{
    const url=new URL(route.request().url()),path=url.pathname
    if(path.endsWith('/creators'))return json(route,{items:[]})
    if(path.endsWith('/split-stats'))return json(route,{image_count:201,counts:{unassigned:201,train:0,val:0,test:0}})
    if(path.endsWith('/members')){
      const size=Number(url.searchParams.get('page_size')||50),number=Number(url.searchParams.get('page')||1)
      if(url.searchParams.get('ids_only')==='true')requestedPages.push(number)
      const items=rows.slice((number-1)*size,number*size).map(item=>url.searchParams.get('ids_only')==='true'?{id:item.id,type:item.type}:item)
      return json(route,{items,total:201})
    }
    if(path.endsWith('/versions')||path.endsWith('/models')||path.endsWith('/tag-distribution'))return json(route,{items:[],total:0})
    if(path.endsWith('/datasets'))return json(route,{items:[dataset],total:1})
    return json(route,dataset)
  })
  await page.route(/\/api\/v1\/datasets\/dataset-1\/members(?:\?|$)/,route=>{
    const url=new URL(route.request().url())
    const size=Number(url.searchParams.get('page_size')||50),number=Number(url.searchParams.get('page')||1)
    if(url.searchParams.get('ids_only')==='true')requestedPages.push(number)
    const items=rows.slice((number-1)*size,number*size).map(item=>url.searchParams.get('ids_only')==='true'?{id:item.id,type:item.type}:item)
    return json(route,{items,total:201})
  })
  await page.addInitScript(value=>localStorage.setItem('cv-archive-session',JSON.stringify(value)),tokens)
  await page.goto('/')
  await page.locator('.sidebar nav').getByRole('button',{name:/数据集/}).click()
  await page.locator('.dataset-table').getByRole('button',{name:/权限测试数据集/}).click()
  await page.getByRole('button',{name:'数据管理'}).click()
  await expect(page.locator('.member-grid article')).toHaveCount(50)
  const pair=page.getByRole('group',{name:'选择数据集成员范围'})
  await pair.getByRole('button',{name:'当页'}).click()
  await expect(page.locator('.batch-bar')).toContainText('已选 50 项')
  await pair.getByRole('button',{name:'全部'}).click()
  await expect(page.locator('.batch-bar')).toContainText('已选 201 项')
  expect(requestedPages).toEqual([1,2])
  await expect(page.locator('.batch-split')).toContainText('批量设置图片分类（201 张）')
})

for(const [menu,label] of [
  ['overview','系统概览'],['project_overview','项目概览'],['library','素材库'],['datasets','数据集'],
  ['relations','关联关系'],['lineage','模型溯源'],['downloads','任务中心'],['trash','回收站'],
  ['tags','标签管理'],['formats','格式管理'],['parameters','参数管理'],['admin','用户管理'],
  ['roles','角色管理'],['logs','系统日志'],
] as const) {
  test(`仅授予${label}菜单时侧栏只显示该菜单`,async ({page})=>{
    const roleTokens={...tokens,user:{id:`role-${menu}`,username:`role-${menu}`,roles:['custom'],menu_permissions:[menu],action_permissions:[]}}
    await mockApi(page,[],0,roleTokens)
    await page.addInitScript(value=>localStorage.setItem('cv-archive-session',JSON.stringify(value)),roleTokens)
    await page.goto('/')
    const nav=page.locator('.sidebar nav')
    await expect(nav.locator('button')).toHaveCount(1)
    await expect(nav.locator('button').first()).toContainText(label)
    await expect(nav.locator('button').first()).toHaveClass(/active/)
  })
}

test('操作权限缺少归属菜单时界面不暴露操作',async ({page})=>{
  const roleTokens={...tokens,user:{id:'scoped-role',username:'scoped-role',roles:['custom'],menu_permissions:['library'],action_permissions:['asset_upload','export_create','tag_manage']}}
  const asset={id:'asset-1',name:'测试素材.jpg',type:'image',size:10,status:'ready',tags:{},media:{},created_at:'2026-10-02T01:00:00Z'}
  await mockApi(page,[asset],1,roleTokens)
  await page.addInitScript(value=>localStorage.setItem('cv-archive-session',JSON.stringify(value)),roleTokens)
  await page.goto('/')
  await expect(page.getByRole('button',{name:/上传素材/})).toBeVisible()
  await expect(page.locator('.sidebar nav').getByRole('button',{name:/任务中心|标签管理/})).toHaveCount(0)
  await page.getByLabel('选择 测试素材.jpg').click()
  await expect(page.locator('.batch-bar').getByRole('button',{name:'导出'})).toHaveCount(0)
})

test('素材详情标签删除按钮完整可见且无类别标注只显示框',async ({page})=>{
  const asset={id:'asset-1',name:'测试素材.jpg',type:'image',size:10,status:'ready',tags:{scene:'室内'},media:{width:100,height:100},created_at:'2026-10-02T01:00:00Z'}
  await mockApi(page,[asset])
  await page.route('**/api/v1/tag-definitions',route=>json(route,{items:[{key:'scene',name:'场景',color:'#2fa783',values:['室内']}]}))
  await page.route('**/api/v1/assets/asset-1/annotation-overlays',route=>json(route,{sources:[{
    annotation_asset_id:'annotation-1',annotation_name:'测试标注.txt',format:'YOLO',matched:true,
    items:[{id:'box-1',label:'未命名类别',bbox:{x:.1,y:.1,width:.3,height:.3},polygons:[]},{id:'box-2',label:'安全帽',bbox:{x:.5,y:.5,width:.2,height:.2},polygons:[]}],
  }]}))
  await page.addInitScript(value=>localStorage.setItem('cv-archive-session',JSON.stringify(value)),tokens)
  await page.goto('/')
  await page.locator('.sidebar nav').getByRole('button',{name:/素材库/}).click()
  await page.locator('.asset-grid article').first().getByRole('button',{name:'IMG'}).click()
  const tag=page.locator('.detail-tags .asset-tag').first()
  await tag.hover()
  const remove=tag.getByRole('button',{name:/删除标签/})
  await expect(remove).toBeVisible()
  const geometry=await remove.evaluate(element=>{
    const rect=element.getBoundingClientRect(),point=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2)
    const sheet=element.closest('.detail-sheet')!.getBoundingClientRect()
    return {visible:point===element||element.contains(point),width:rect.width,height:rect.height,withinSheet:rect.left>=sheet.left&&rect.right<=sheet.right&&rect.top>=sheet.top&&rect.bottom<=sheet.bottom}
  })
  expect(geometry).toMatchObject({visible:true,width:18,height:18,withinSheet:true})
  await expect(page.locator('.detail-preview .annotation-layer rect')).toHaveCount(2)
  await expect(page.locator('.detail-preview .annotation-layer text')).toHaveText(['安全帽'])
})
