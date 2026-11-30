<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { api } from './api'
import DatasetView from './DatasetView.vue'
import brandLogoUrl from './assets/brand-logo.svg?no-inline'
import { UploadPauseController } from './uploadPause'
import { jobPollDelay } from './sessionPolicy'
import { useDialogAccessibility } from './dialogAccessibility'
import { nearbyPages } from './relationPagination'
import { resolveActionPermissions, resolveMenuPermissions, type ActionKey, type MenuKey } from './menuPermissions'
import { useConfirmation } from './composables/useConfirmation'
import { useLineageGraph } from './composables/useLineageGraph'
import { useJobs, jobStateText } from './composables/useJobs'
import GlobalSearch from './components/GlobalSearch.vue'
import ConfirmationDialog from './components/ConfirmationDialog.vue'
import ModelParametersDialog from './components/ModelParametersDialog.vue'
import TagOptionSelect from './components/TagOptionSelect.vue'
import OverviewView from './views/OverviewView.vue'
import ProjectOverviewView from './views/ProjectOverviewView.vue'
import JobsView from './views/JobsView.vue'
import TagsView from './views/TagsView.vue'
import FormatsView from './views/FormatsView.vue'
import ParametersView from './views/ParametersView.vue'
import AuditLogsView from './views/AuditLogsView.vue'
import TrashView from './views/TrashView.vue'
import { useAuditLogs } from './composables/useAuditLogs'
import { useTrash } from './composables/useTrash'
import { createAuditPresentation, auditObjectLabels, auditFieldLabels, auditActionText } from './auditPresentation'
import PermissionImpactDialog from './components/PermissionImpactDialog.vue'
import { transferUploads, uploadFileHash, uploadFileKey } from './uploadTransfer'

type Page = MenuKey
type MenuDefinition = { key: Page; name: string }
type ActionDefinition = { key: ActionKey; name: string; menu: Page }
type Skin = 'light' | 'command'
type TagKey = string
type FilterOperator = 'equals' | 'notEquals' | 'contains' | 'notContains' | 'lt' | 'gt' | 'between'
type FilterRule = { id: number; tag: TagKey; operator: FilterOperator; value: string; valueEnd?: string; manualInput?: boolean }
type AssetId = string | number
type Asset = { id:AssetId; name:string; type:string; status:string; scene:string; algorithm:string; tone:string; mark:string; remark:string; createdAt:string; updatedAt:string; size?:number; preview_url?:string|null; tags:Partial<Record<TagKey,string|string[]>>; datasets?:Array<{id:string;name:string;in_current_dataset:boolean;versions:string[]}> }

const page = ref<Page>('overview')
const datasetOpenRequest = ref<{id:string;nonce:number}|null>(null)
const datasetListRequestNonce = ref(0)
const datasetResumeDraft = ref<any>(null)
const skin = ref<Skin>((localStorage.getItem('cv-archive-skin') as Skin) || 'light')
const selected = ref<AssetId[]>([])
const selectedSetId = ref('')
const selectedSetTotal = ref(0)
const selectedSetExcluded = ref<string[]>([])
const exportOpen = ref(false)
const exportBusy = ref(false)
const exportAnnotationCount = ref(0)
const exportAnnotationChoice = ref<'exclude'|'include'>('exclude')
const exportSelection = ref<{asset_ids?:string[];selection_id?:string;excluded_ids?:string[]}>({})
const exportSelectedCount = ref(0)
const assetAllCursor = ref<string|null>(null)
const assetAllLoading = ref(false)
const query = ref('')
const status = ref('全部状态')
const scene = ref('全部场景')
const noTags = ref(false)
const selectedAssetTypes = ref<string[]>([])
const assetPage = ref(1)
const assetPageSize = ref(50)
const assetSort = ref('created_at')
const assetDirection = ref<'asc'|'desc'>('desc')
const matchMode = ref<'all' | 'any'>('all')
const filterRules = ref<FilterRule[]>([])
const appliedMatchMode = ref<'all' | 'any'>('all')
const appliedFilterRules = ref<FilterRule[]>([])
let nextRuleId = 2
const density = ref<'comfortable' | 'compact'>('comfortable')
const libraryView = ref<'cards'|'table'>('cards')
const columnSettingsOpen = ref(false)
const assetColumns = ref<string[]>(['name','type','size','tags','createdAt','status'])
const assetColumnDefinitions = [
  {key:'name',label:'名称',required:true}, {key:'type',label:'类型'}, {key:'size',label:'大小'},
  {key:'tags',label:'标签'}, {key:'createdAt',label:'创建时间'}, {key:'updatedAt',label:'修改时间'},
  {key:'status',label:'处理状态'}, {key:'remark',label:'备注'},
]
const detailId = ref<AssetId | null>(null)
const detailAsset = ref<any>(null)
const modelParametersAssetId = ref<string|null>(null)
const modelParametersDialog = ref<InstanceType<typeof ModelParametersDialog>|null>(null)
const assetHistory = ref<any[]>([])
const assetHistoryExpanded = ref(false)
const visibleAssetHistory = computed(() => assetHistoryExpanded.value ? assetHistory.value : assetHistory.value.slice(0, 3))
const assetHistoryLoading = ref(false)
const assetHistoryTotal = ref(0)
let assetDetailGeneration = 0
const annotationSources = ref<any[]>([])
const selectedAnnotationSourceId = ref('')
const annotationLoading = ref(false)
const mediaViewerOpen = ref(false)
const pickerPreviewAsset = ref<any>(null)
const mediaViewerZoom = ref(1)
const mediaViewerAnnotations = ref(true)
const detailSheetScrolling = ref(false)
let detailScrollTimer: number | null = null
const relationPreviewScrolling = ref(false)
let relationPreviewScrollTimer: number | null = null
const transientScrollbarTimers = new Map<Element, number>()
let pageScrollbarTimer: number | null = null
let assetLoadGeneration = 0
const toast = ref('')
const toastKind = ref<'success'|'error'>('success')
const { confirmOpen, confirmMessage, confirmUsageImpact, deleteConfirmationStage, confirmBusy,
  confirmTitle, confirmActionText, askConfirmation, runConfirmedAction, cancelConfirmation } = useConfirmation(notifyError)
const permissionImpactOpen = ref(false)
const permissionImpact = ref<any>(null)
const permissionImpactBusy = ref(false)
let pendingPermissionImpactAction: (() => void | Promise<void>) | null = null
const showLogin = ref(!api.session())
const loginUsername = ref('admin')
const loginPassword = ref('admin')
const loginBusy = ref(false)
const loginError = ref('')
const loginRemember = ref(true)
const currentUser = ref<any>(api.session()?.user || null)
const serviceStatus = ref<{state:'online'|'degraded'|'offline';message:string;checks?:Record<string,boolean>}>({state:'online',message:'服务连接正常'})
let serviceHealthTimer: number | null = null
const myPermissionsOpen = ref(false)
const myPermissionSummary = ref<any>(null)
const menuDefinitions = ref<MenuDefinition[]>([
  {key:'overview',name:'系统概览'}, {key:'project_overview',name:'项目概览'}, {key:'library',name:'素材库'}, {key:'datasets',name:'数据集'}, {key:'relations',name:'关联关系'},
  {key:'lineage',name:'模型溯源'}, {key:'downloads',name:'任务中心'}, {key:'trash',name:'回收站'},
  {key:'tags',name:'标签管理'}, {key:'formats',name:'格式管理'}, {key:'parameters',name:'参数管理'}, {key:'admin',name:'用户管理'}, {key:'roles',name:'角色管理'}, {key:'logs',name:'系统日志'},
])
const roleMenuPermissions = ref<Record<string,Page[]>>({
  admin: menuDefinitions.value.map(item=>item.key),
  data_manager: ['overview','project_overview','library','datasets','relations','lineage','downloads','trash'],
  annotator: ['overview','project_overview','library','datasets','relations','downloads'],
  ml_engineer: ['overview','project_overview','library','datasets','relations','lineage','downloads'],
  viewer: ['overview','project_overview','library','datasets','relations','lineage','downloads'],
  custom: [],
})
const actionDefinitions = ref<ActionDefinition[]>([
  {key:'asset_upload',name:'上传素材',menu:'library'}, {key:'asset_edit',name:'编辑素材',menu:'library'},
  {key:'asset_delete',name:'删除素材',menu:'library'}, {key:'saved_view_manage',name:'管理保存视图',menu:'library'},
  {key:'dataset_create_edit',name:'创建与编辑数据集',menu:'datasets'}, {key:'dataset_members_manage',name:'管理数据集成员',menu:'datasets'},
  {key:'dataset_version_publish',name:'发布数据集版本',menu:'datasets'}, {key:'dataset_version_restore',name:'恢复数据集版本',menu:'datasets'},
  {key:'dataset_delete',name:'删除数据集',menu:'datasets'}, {key:'dataset_model_manage',name:'管理数据集模型关联',menu:'datasets'},
  {key:'relation_manage',name:'建立关联关系',menu:'relations'}, {key:'relation_revoke',name:'撤销关联关系',menu:'relations'},
  {key:'export_create',name:'创建导出任务',menu:'downloads'}, {key:'trash_manage',name:'管理回收站',menu:'trash'},
  {key:'tag_manage',name:'管理标签',menu:'tags'}, {key:'format_manage',name:'管理格式',menu:'formats'}, {key:'parameter_manage',name:'管理模型指标参数',menu:'parameters'},
  {key:'user_manage',name:'管理用户',menu:'admin'}, {key:'role_manage',name:'管理角色',menu:'roles'},
])
const roleActionPermissions = ref<Record<string,ActionKey[]>>({
  admin: actionDefinitions.value.map(item=>item.key),
  data_manager: ['asset_upload','asset_edit','asset_delete','saved_view_manage','dataset_create_edit','dataset_members_manage','dataset_version_publish','dataset_version_restore','dataset_delete','dataset_model_manage','relation_manage','relation_revoke','export_create','trash_manage'],
  annotator: ['asset_upload','asset_edit','saved_view_manage','dataset_create_edit','dataset_members_manage','dataset_version_publish','relation_manage','export_create'],
  ml_engineer: ['asset_upload','asset_edit','saved_view_manage','dataset_create_edit','dataset_members_manage','dataset_version_publish','dataset_model_manage','relation_manage','export_create'], viewer: ['saved_view_manage'], custom: [],
})
const permissionGroups = computed(() => menuDefinitions.value.map(menu => ({
  ...menu,
  actions: actionDefinitions.value.filter(action => action.menu === menu.key),
})))
const currentMenuPermissions = computed<Page[]>(() => {
  return resolveMenuPermissions(currentUser.value, roleMenuPermissions.value)
})
const hasSystemMenuPermission = computed(() => ['tags','formats','parameters','admin','roles','logs'].some(item=>currentMenuPermissions.value.includes(item as Page)))
const hasAssetMenuPermission = computed(() => ['library','datasets','relations','lineage','downloads','trash'].some(item=>currentMenuPermissions.value.includes(item as Page)))
function canViewMenu(menu:Page) { return currentMenuPermissions.value.includes(menu) }
const currentActionPermissions = computed(() => resolveActionPermissions(currentUser.value, roleActionPermissions.value))
function can(action:ActionKey) {
  const menu=actionDefinitions.value.find(item=>item.key===action)?.menu
  return Boolean(menu&&currentMenuPermissions.value.includes(menu)&&currentActionPermissions.value.includes(action))
}
function firstAllowedPage() { return menuDefinitions.value.find(item=>canViewMenu(item.key))?.key || 'library' }
api.onSessionExpired(resetAuthenticatedView)
api.onServiceStatus(status => { serviceStatus.value = status })
const uploadOpen = ref(false)
const uploadFiles = ref<File[]>([])
const uploadTypeOverrides = ref<Record<string,string>>({})
const uploadBusy = ref(false)
const uploadPaused = ref(false)
const uploadProgress = ref(0)
const uploadCompleted = ref(0)
const uploadError = ref('')
const uploadConflictResult = ref<any>(null)
const uploadConflictChecking = ref(false)
const uploadConflictExpanded = ref('')
const resumableUploads = ref<any[]>([])
const resumableUploadsLoading = ref(false)
const uploadPauseController = new UploadPauseController(paused => { uploadPaused.value = paused })
const batchTagOpen = ref(false)
const batchTagAction = ref<'add'|'remove'>('add')
const batchTagKey = ref<TagKey>('status')
const batchTagValue = ref('')
const batchTagNewMode = ref(false)
const batchTagNewValue = ref('')
const batchTagBusy = ref(false)
const batchTagLoading = ref(false)
const batchTagTarget = ref<'library'|'upload'|'detail'>('library')
const batchResultOpen = ref(false)
const batchResultTitle = ref('')
const batchResult = ref<any>({succeeded_count:0,failed_count:0,details:[],details_truncated:false})
const uploadTags = ref<Record<string,string[]>>({})
const remarkDraft = ref('')
const remarkSaving = ref(false)
const revokeReason = ref('')
const relationWorkflow = ref<'auto'|'model'>('auto')
const autoRelationLoading = ref(false)
let autoRelationRequest: AbortController | null = null
let autoRelationSubmission = ''
const relationPickerOpen = ref(false)
const relationPickerItems = ref<any[]>([])
const relationPickerQuery = ref('')
const relationPickerType = ref('')
const relationPickerPage = ref(1)
const relationPickerTotal = ref(0)
const relationPickerLoading = ref(false)
const relationPickerPageSize = ref(50)
const relationPickerNoTags = ref(false)
const relationPickerMatch = ref<'all'|'any'>('all')
const relationPickerRules = ref<FilterRule[]>([])
const relationPickerSelection = ref<any[]>([])
const relationPickerContext = ref<'model'|'model-target'>('model')
const relationPickerOriginPage = ref<Page>('relations')
const selectedModel = ref<any>(null)
const modelTargets = ref<any[]>([])
const relationDatasets = ref<any[]>([])
const relationDatasetPage = ref(1)
const relationDatasetTotal = ref(0)
const relationDatasetLoading = ref(false)
const relationDatasetPageSize = 50
const relationVersions = ref<any[]>([])
const relationDatasetId = ref('')
const relationVersionId = ref('')
const relationSelectOpen = ref<'dataset'|'version'|''>('')
const relationPreviewOpen = ref(false)
const relationPreviewKind = ref<'auto'|'general'>('general')
const relationPreview = ref<any>(null)
const relationDatasetEffects = computed(() => {
  const grouped = new Map<string, { dataset_id:string; dataset_name:string; added:Set<string>; removed:Set<string> }>()
  for (const item of relationPreview.value?.ready || []) {
    for (const effect of item.dataset_effects || []) {
      const id = String(effect.dataset_id)
      let group = grouped.get(id)
      if (!group) {
        group = { dataset_id:id, dataset_name:effect.dataset_name || id, added:new Set(), removed:new Set() }
        grouped.set(id, group)
      }
      for (const assetId of effect.added || []) group.added.add(String(assetId))
      for (const assetId of effect.removed || []) group.removed.add(String(assetId))
    }
  }
  return [...grouped.values()].map(group => ({
    dataset_id:group.dataset_id, dataset_name:group.dataset_name,
    added:group.added.size, removed:group.removed.size,
  }))
})
const relationSubmitting = ref(false)
const lineagePickerOpen = ref(false)
const lineagePickerItems = ref<any[]>([])
const lineagePickerQuery = ref('')
const lineagePickerPage = ref(1)
const lineagePickerTotal = ref(0)
const lineagePickerLoading = ref(false)
const jobs = useJobs(notify, notifyError, askConfirmation)
const { rows: jobRows, allTotal: jobAllTotal, load: loadJobs, clear: clearJobs } = jobs
let jobPoll: number | null = null
const tagRows = ref<any[]>([])
const demoState = ref<'normal' | 'loading' | 'empty' | 'error' | 'forbidden'>('normal')
const relationPage = ref(1)
const relationPageSize = ref(10)
const relationDetailId = ref<string | number | null>(null)
const relationDetailData = ref<any>(null)
const relationTotal = ref(0)
const relationHistoryQuery = ref('')
const relationHistoryAssetId = ref('')
const relationHistoryType = ref('')
const relationHistoryStatus = ref('')
const relationHistoryCreator = ref('')
const relationHistoryFrom = ref('')
const relationHistoryTo = ref('')
const assetTotal = ref(0)
const assetFilteredTotal = ref(0)
const untaggedTotal = ref(0)
const assetTypeCounts = ref<Record<string,number>>({image:0,video:0,annotation:0,model:0,archive:0,image_annotation:0,other:0})
const storageStats = ref({total:0,used:0,free:0})
const savedViewRows = ref<any[]>([])
const collectionOpen = ref(false)
const collectionName = ref('')
const collectionDescription = ref('')
const collectionFreeze = ref(true)
const tagOpen = ref(false)
const editingTagKey = ref<string | null>(null)
const newTag = ref({name:'',key:'',remark:'',values:'',color:'#64748b',free_input:false})
const tagPickerColor = ref('#64748b')
const tagValueRows = ref<Array<{id:number;value:string;editing:boolean}>>([])
const duplicateTagValueIds = computed(() => {
  const seen=new Map<string,number>()
  const duplicates=new Set<number>()
  for (const row of tagValueRows.value) {
    const value=row.value.trim().toLocaleLowerCase()
    if (!value) continue
    const first=seen.get(value)
    if (first!==undefined) { duplicates.add(first); duplicates.add(row.id) }
    else seen.set(value,row.id)
  }
  return duplicates
})
let nextTagValueId = 1
const savedViewOpen = ref(false)
const savedViewName = ref('')
const savedViewScope = ref<'private'|'team'>('private')
const editingViewId = ref<string | null>(null)
const userRows = ref<any[]>([])
const audit = useAuditLogs(notify, notifyError)
const { load: loadAuditLogs, openDetail: openAuditDetail, clear: clearAuditLogs } = audit
const userOpen = ref(false)
const permissionTemplateOpen = ref(false)
const permissionTemplates = ref<any[]>([])
const roleDefinitions = ref<any[]>([])
const roleEditorOpen = ref(false)
const editingRoleTemplateId = ref<string|null>(null)
const editingFixedRoleKey = ref<string|null>(null)
const roleTemplateDraft = ref<{name:string;description:string;menu_permissions:Page[];action_permissions:ActionKey[]}>({name:'',description:'',menu_permissions:['overview','library'],action_permissions:[]})
const editingUserId = ref<string|null>(null)
const newUser = ref<{username:string;password:string;role:string;status:string;menu_permissions:Page[];action_permissions:ActionKey[]}>({username:'',password:'',role:'viewer',status:'active',menu_permissions:[],action_permissions:[]})
const formatRows = ref<any[]>([])
const formatsLoaded = ref(false)
const formatOpen = ref(false)
const editingFormatType = ref('')
const newFormatType = ref('')
const formatRemark = ref('')
const formatValueRows = ref<Array<{id:number;value:string;editing:boolean;protected:boolean}>>([])
let nextFormatValueId = 1
const trash = useTrash({ mapAsset, refreshAssets: loadAssets, notify, notifyError, confirm: askConfirmation, showBatchResult })
const { total: trashTotal, load: loadTrash, clear: clearTrash } = trash

const assets = ref<Asset[]>([])
const tagDefinitions = computed(() => tagRows.value.map((tag:any) => ({key:tag.key,label:tag.name,color:tag.color || '#64748b',values:tag.values || [],free_input:Boolean(tag.free_input)})))
const batchTagOptions = computed(() => tagDefinitions.value.map(tag => ({value:tag.key,label:tag.label,color:tag.color})))
const batchTagValueOptions = computed(() => [
  ...(selectedTagDefinition(batchTagKey.value)?.values || []).map((value:string) => ({value:`existing:${value}`,label:value,rawValue:value,color:selectedTagDefinition(batchTagKey.value)?.color})),
  ...(batchTagAction.value==='add'&&can('tag_manage') ? [{value:'action:create',label:'<新建标签值>',rawValue:'',color:selectedTagDefinition(batchTagKey.value)?.color}] : []),
])
const batchTagSelectedValue = computed(() => batchTagValueOptions.value.find(option=>option.value===batchTagValue.value)?.rawValue || '')
const batchTagValueDuplicate = computed(() => selectedTagDefinition(batchTagKey.value)?.values?.some((value:string) => value.trim().toLocaleLowerCase() === batchTagNewValue.value.trim().toLocaleLowerCase()) || false)
const datasetStatusValues = computed(() => tagRows.value.find((tag:any) => tag.key === 'status')?.values || ['待整理','未标注','已标注','审核中','待复核','已训练'])
const datasetProjectValues = computed<string[]>(() => tagRows.value.find((tag:any) => tag.key === 'project')?.values || [])
const filterDefinitions = computed(() => [{key:'remark',label:'备注',values:[],free_input:true},{key:'created_at',label:'创建时间',values:[],free_input:false,time:true},{key:'updated_at',label:'修改时间',values:[],free_input:false,time:true}, ...tagDefinitions.value])
const uploadTagEntries = computed(() => Object.entries(uploadTags.value).flatMap(([key,values]) => values.map(value => ({key,value,label:tagDefinitions.value.find((tag:any)=>tag.key===key)?.label || key}))))
const uploadConflictGroups = computed(() => uploadConflictResult.value?.groups || [])
const assetTypeLabels: Record<string,string> = { image:'图片', video:'视频', annotation:'标注', model:'模型', dataset:'数据集', dataset_version:'数据集版本', snapshot:'数据集', manual:'数据集', archive:'压缩文件', image_annotation:'图片+标注', other:'其他', asset:'素材' }
const manageableFormatTypes = ['image','video','annotation','model','archive','image_annotation']
const availableFormatTypes = computed(() => manageableFormatTypes.filter(type => !formatRows.value.some(row => row.asset_type === type)))
const relationTypeLabels: Record<string,string> = { annotates:'对应标注', contains:'属于数据集', trained_on:'用于训练', produced_by:'由训练产生', version_of:'版本关系' }
const historyRelationTypeLabels: Record<string,string> = {annotates:'对应标注',trained_on:'用于训练'}
const roleLabels: Record<string,string> = { admin:'管理员', data_manager:'数据管理员', annotator:'标注员', ml_engineer:'算法工程师', viewer:'只读访客', custom:'自定义' }
const userStatusLabels: Record<string,string> = { active:'正常', disabled:'已停用' }
const auditPermissionLabels = computed<Record<string,string>>(()=>Object.fromEntries([
  ...menuDefinitions.value.map(item=>[item.key,item.name]),
  ...actionDefinitions.value.map(item=>[item.key,item.name]),
]))
const auditPresentation = createAuditPresentation({
  fieldLabels: auditFieldLabels,
  objectLabels: auditObjectLabels,
  permissionLabels: () => auditPermissionLabels.value,
  roleText,
  formatStorageSize,
})

const relationHistory = ref<any[]>([])
const lineageRoot = ref<any>(null)
const lineageNodes = ref<any[]>([])
const lineageEdges = ref<any[]>([])
const lineageMembersTruncated = ref(false)
const lineageMemberTotal = ref(0)
const lineageLoading = ref(false)
const lineageView = ref<'graph'|'list'>('graph')
const lineageTypeFilter = ref('')
const lineageExpanded = ref('')
const effectiveAssetPageSize = computed(() => assetPageSize.value === 0 ? 200 : assetPageSize.value)
const assetPages = computed(() => assetPageSize.value === 0 ? 1 : Math.max(1, Math.ceil(assetFilteredTotal.value / assetPageSize.value)))
watch(skin, (value) => localStorage.setItem('cv-archive-skin', value))
watch([query,noTags,selectedAssetTypes,matchMode,filterRules,appliedMatchMode,appliedFilterRules,assetSort,assetDirection,assetPageSize,density,libraryView,assetColumns], persistLibraryPreferences, {deep:true})

const filtered = computed(() => assets.value)

const activeAsset = computed(() => detailAsset.value || assets.value.find((asset) => asset.id === detailId.value))
const viewerAsset = computed(() => pickerPreviewAsset.value || activeAsset.value)
const activeAssetIndex = computed(() => filtered.value.findIndex(asset => String(asset.id) === String(detailId.value)))
const hasPreviousAsset = computed(() => activeAssetIndex.value > 0)
const hasNextAsset = computed(() => activeAssetIndex.value >= 0 && activeAssetIndex.value < filtered.value.length - 1)
const pagedRelations = computed(() => relationHistory.value)
const relationPages = computed(() => Math.max(1, Math.ceil(relationTotal.value / relationPageSize.value)))
const visibleRelationPages = computed(() => nearbyPages(relationPages.value, relationPage.value))
const activeRelation = computed(() => relationDetailData.value || relationHistory.value.find((item) => item.id === relationDetailId.value) || lineageEdges.value.find((item:any) => item.id === relationDetailId.value))
const activeRelationIndex = computed(() => relationHistory.value.findIndex(item => String(item.id) === String(relationDetailId.value)))
const hasPreviousRelation = computed(() => activeRelationIndex.value > 0)
const hasNextRelation = computed(() => activeRelationIndex.value >= 0 && activeRelationIndex.value < relationHistory.value.length - 1)
const openDialogCount = computed(() => [activeAsset.value,modelParametersAssetId.value,activeRelation.value,uploadOpen.value,batchTagOpen.value,batchResultOpen.value,collectionOpen.value,savedViewOpen.value,tagOpen.value,confirmOpen.value,permissionImpactOpen.value,userOpen.value,permissionTemplateOpen.value,roleEditorOpen.value,columnSettingsOpen.value,myPermissionsOpen.value,mediaViewerOpen.value&&viewerAsset.value,formatOpen.value,relationPickerOpen.value,relationPreviewOpen.value,exportOpen.value].filter(Boolean).length)
const selectedCount = computed(() => selectedSetId.value ? selectedSetTotal.value - selectedSetExcluded.value.length : selected.value.length)
const allCurrentSelected = computed(() => Boolean(filtered.value.length) && filtered.value.every(asset => isAssetSelected(asset.id)))
const relationPickerSelectedIds = computed(() => relationPickerSelection.value.map(item => String(item.id)))
const relationPickerPages = computed(() => relationPickerPageSize.value === 0 ? 1 : Math.max(1,Math.ceil(relationPickerTotal.value/relationPickerPageSize.value)))
const { filteredLineageEdges, lineageGroups, lineageAssetGroups, lineageDatasets,
  lineageDisplayedNodeCount, lineageDisplayedRelationCount, toggleLineageGroup } = useLineageGraph({
  edges:lineageEdges, nodes:lineageNodes, root:lineageRoot,
  typeFilter:lineageTypeFilter, expanded:lineageExpanded, typeLabels:assetTypeLabels,
})
function resetLineagePage() {
  lineageRoot.value = null
  lineageNodes.value = []
  lineageEdges.value = []
  lineageTypeFilter.value = ''
  lineageExpanded.value = ''
  lineageView.value = 'graph'
  selectedModel.value = null
}
const storageUsedPercent = computed(() => storageStats.value.total ? Math.round(storageStats.value.used / storageStats.value.total * 100) : 0)
const storageFreePercent = computed(() => storageStats.value.total ? 100 - storageUsedPercent.value : 0)
const hasStorageStats = computed(() => Number.isFinite(storageStats.value.total) && storageStats.value.total > 0 && Number.isFinite(storageStats.value.free) && storageStats.value.free >= 0)
function applyStorageStats(value:unknown) {
  const stats = value as {total?:number;used?:number;free?:number}|null
  storageStats.value = stats && [stats.total,stats.used,stats.free].every(item=>typeof item==='number'&&Number.isFinite(item)&&item>=0) && Number(stats.total)>0
    ? {total:Number(stats.total),used:Number(stats.used),free:Number(stats.free)}
    : {total:0,used:0,free:0}
}
async function loadStorageStats() {
  if (!canViewMenu('library')) return
  try { applyStorageStats((await api.assetStats()).storage) }
  catch { storageStats.value={total:0,used:0,free:0} }
}

function isAssetSelected(id:AssetId) {
  return selectedSetId.value ? !selectedSetExcluded.value.includes(String(id)) : selected.value.includes(id)
}
function clearSelection() {
  selected.value=[]; selectedSetId.value=''; selectedSetTotal.value=0; selectedSetExcluded.value=[]
}
function selectedPayload() {
  return selectedSetId.value
    ? {selection_id:selectedSetId.value,excluded_ids:[...selectedSetExcluded.value]}
    : {asset_ids:selected.value.map(String)}
}
function toggleSelect(id: AssetId) {
  if (selectedSetId.value) {
    selectedSetExcluded.value = selectedSetExcluded.value.includes(String(id))
      ? selectedSetExcluded.value.filter(item=>item!==String(id))
      : [...selectedSetExcluded.value,String(id)]
    return
  }
  selected.value = selected.value.includes(id) ? selected.value.filter((item) => item !== id) : [...selected.value, id]
}

function selectCurrentPage() {
  if (selectedSetId.value) {
    const currentIds=new Set(filtered.value.map(asset=>String(asset.id)))
    selectedSetExcluded.value=selectedSetExcluded.value.filter(id=>!currentIds.has(id))
    return
  }
  selected.value = Array.from(new Set([...selected.value, ...filtered.value.map(asset => asset.id)]))
}

async function selectAllFilteredAssets() {
  try {
    const result = await api.createAssetSelection({
      q:query.value.trim(),no_tags:noTags.value,asset_type:[...selectedAssetTypes.value],
      match:appliedMatchMode.value,
      tag:appliedFilterRules.value.map(rule=>`${rule.tag}:${serializedFilterOperator(rule)}:${serializedFilterValue(rule)}`),
    })
    selected.value=[]; selectedSetId.value=result.selection_id; selectedSetTotal.value=result.total; selectedSetExcluded.value=[]
  } catch (error) { notifyError(error instanceof Error?error.message:'选择全部素材失败') }
}

function assetListParams(page:number, pageSize:number) {
  const params = new URLSearchParams({page:String(page),page_size:String(pageSize),match:appliedMatchMode.value,sort:assetSort.value,direction:assetDirection.value})
  if (query.value.trim()) params.set('q', query.value.trim())
  if (noTags.value) params.set('no_tags','true')
  selectedAssetTypes.value.forEach(type => params.append('asset_type', type))
  appliedFilterRules.value.forEach(rule => params.append('tag', `${rule.tag}:${serializedFilterOperator(rule)}:${serializedFilterValue(rule)}`))
  return params
}

async function loadMoreAssets() {
  if (!assetAllCursor.value || assetAllLoading.value) return
  assetAllLoading.value=true
  try {
    const params=assetListParams(1,200)
    params.set('after',assetAllCursor.value)
    const result=await api.assets(params)
    assets.value.push(...result.items.map(mapAsset))
    assetAllCursor.value=result.next_cursor||null
  } catch (error) { notifyError(error instanceof Error?error.message:'加载素材失败') }
  finally { assetAllLoading.value=false }
}

function invertCurrentPageSelection() {
  if (selectedSetId.value) {
    const excluded=new Set(selectedSetExcluded.value)
    filtered.value.forEach(asset=>excluded.has(String(asset.id))?excluded.delete(String(asset.id)):excluded.add(String(asset.id)))
    selectedSetExcluded.value=[...excluded]
    return
  }
  const currentIds = filtered.value.map(asset => asset.id)
  const currentSet = new Set(currentIds)
  selected.value = [...selected.value.filter(id => !currentSet.has(id)), ...currentIds.filter(id => !selected.value.includes(id))]
}

function notify(message: string, kind: 'success'|'error' = 'success') {
  const normalizedMessage = kind === 'error' ? message.replace(/^\s*[✓√]\s*/, '') : message
  toast.value = normalizedMessage
  toastKind.value = kind
  window.setTimeout(() => { if (toast.value === normalizedMessage) toast.value = '' }, 2400)
}

function notifyError(message: string) {
  notify(message, 'error')
}

function setPage(next: Page) {
  if (!canViewMenu(next)) return
  datasetOpenRequest.value = null
  if (next === 'datasets') datasetListRequestNonce.value++
  page.value = next
  detailId.value = null; detailAsset.value = null
  relationDetailId.value = null; relationDetailData.value = null; revokeReason.value = ''
  if (next === 'library') void Promise.all([loadAssets(), loadFormats()])
  if (next === 'datasets') void loadTags()
  if (next === 'relations') { void loadRelations(); void loadRelationDatasets() }
  if (next === 'downloads') { void loadJobs(); startJobPolling() }
  if (next === 'trash') void loadTrash()
  if (next === 'tags') void loadTags()
  if (next === 'formats') void loadFormats()
  if (next === 'admin') void loadAdmin()
  if (next === 'roles') void loadRoles()
  if (next === 'logs') void loadAuditLogs()
}

async function loadCurrentPage() {
  if (page.value === 'overview') return
  else if (page.value === 'library') await Promise.all([loadAssets(), loadFormats()])
  else if (page.value === 'datasets') await loadTags()
  else if (page.value === 'relations') await Promise.all([loadRelations(), loadRelationDatasets()])
  else if (page.value === 'downloads') { await loadJobs(); startJobPolling() }
  else if (page.value === 'trash') await loadTrash()
  else if (page.value === 'tags') await loadTags()
  else if (page.value === 'formats') await loadFormats()
  else if (page.value === 'admin') await loadAdmin()
  else if (page.value === 'roles') await loadRoles()
  else if (page.value === 'logs') await loadAuditLogs()
}

function openGlobalResult(groupType:string, item:any) {
  if (groupType==='asset'||groupType==='model') { setPage('library'); query.value=item.name; applyAssetFilters() }
  else if (groupType==='dataset') { setPage('datasets'); datasetOpenRequest.value={id:item.id,nonce:Date.now()} }
  else if (groupType==='job') setPage('downloads')
  else if (groupType==='relation') { setPage('relations'); void openRelationDetail(item) }
  else if (groupType==='user') setPage('admin')
  else if (groupType==='role') setPage('roles')
  else if (groupType==='log') { setPage('logs'); openAuditDetail(item) }
}

function libraryPreferenceKey() { return `cv-archive-library:${currentUser.value?.id || currentUser.value?.username || 'anonymous'}` }
function persistLibraryPreferences() {
  if (!currentUser.value) return
  localStorage.setItem(libraryPreferenceKey(), JSON.stringify({
    query:query.value,noTags:noTags.value,selectedAssetTypes:selectedAssetTypes.value,matchMode:matchMode.value,
    filterRules:filterRules.value.map(({id,...rule})=>rule),appliedMatchMode:appliedMatchMode.value,
    appliedFilterRules:appliedFilterRules.value.map(({id,...rule})=>rule),assetSort:assetSort.value,
    assetDirection:assetDirection.value,assetPageSize:assetPageSize.value,density:density.value,
    libraryView:libraryView.value,assetColumns:assetColumns.value,
  }))
}
function restoreLibraryPreferences() {
  try {
    const saved=JSON.parse(localStorage.getItem(libraryPreferenceKey()) || '{}')
    query.value=saved.query||'';noTags.value=Boolean(saved.noTags);selectedAssetTypes.value=Array.isArray(saved.selectedAssetTypes)?saved.selectedAssetTypes:[]
    matchMode.value=saved.matchMode==='any'?'any':'all';appliedMatchMode.value=saved.appliedMatchMode==='any'?'any':'all'
    filterRules.value=(saved.filterRules || []).filter((rule:any)=>String(rule.value || '').trim()).map((rule:any)=>({...rule,id:nextRuleId++}))
    appliedFilterRules.value=(saved.appliedFilterRules||[]).map((rule:any)=>({...rule,id:nextRuleId++}))
    assetSort.value=['created_at','name','size'].includes(saved.assetSort)?saved.assetSort:'created_at';assetDirection.value=saved.assetDirection==='asc'?'asc':'desc'
    assetPageSize.value=[0,20,50,100,200].includes(saved.assetPageSize)?saved.assetPageSize:50;density.value=saved.density==='compact'?'compact':'comfortable'
    libraryView.value=saved.libraryView==='table'?'table':'cards'
    const valid=assetColumnDefinitions.map(item=>item.key);assetColumns.value=Array.isArray(saved.assetColumns)?saved.assetColumns.filter((key:string)=>valid.includes(key)):assetColumns.value
    if (!assetColumns.value.includes('name')) assetColumns.value.unshift('name')
  } catch { localStorage.removeItem(libraryPreferenceKey()) }
}
function toggleAssetColumn(key:string) {
  if (key==='name') return
  assetColumns.value=assetColumns.value.includes(key)?assetColumns.value.filter(item=>item!==key):[...assetColumns.value,key]
  persistLibraryPreferences()
}
function assetColumnValue(asset:Asset,key:string) {
  if (key==='size') return formatStorageSize(Number(asset.size||0))
  if (key==='tags') return assetTagValues(asset).join('、')||'—'
  if (key==='status') return asset.status==='processing'||asset.status==='queued'?'处理中':asset.status==='failed'?'处理失败':'已完成'
  return String((asset as any)[key] || '—')
}

async function openAsset(asset:Asset) {
  const generation = ++assetDetailGeneration
  const isCurrent = () => generation === assetDetailGeneration && detailId.value === asset.id
  detailId.value = asset.id; detailAsset.value = asset
  assetHistory.value = []
  assetHistoryTotal.value = 0
  assetHistoryLoading.value = false
  annotationLoading.value = false
  assetHistoryExpanded.value = false
  remarkDraft.value = asset.remark || ''
  annotationSources.value = []
  selectedAnnotationSourceId.value = ''
  if (!api.session()) return
  try {
    const [detail, history] = await Promise.all([
      api.asset(String(asset.id)),
      api.assetHistory(String(asset.id)).catch(() => ({items:[]})),
    ])
    if (!isCurrent()) return
    detailAsset.value = {
      ...asset,
      ...detail,
      type: assetTypeLabels[detail.type] || detail.type || asset.type,
      scene: detail.tags?.scene || '',
      algorithm: detail.tags?.algorithm || '',
      mark: detail.media?.extension || detail.mime_type || asset.mark,
      createdAt: detail.created_at ? new Date(detail.created_at).toLocaleString('zh-CN') : asset.createdAt,
      updatedAt: detail.modified_at ? new Date(detail.modified_at).toLocaleString('zh-CN') : detail.created_at ? new Date(detail.created_at).toLocaleString('zh-CN') : asset.updatedAt || asset.createdAt,
    }
    remarkDraft.value = detail.remark || ''
    assetHistory.value = history.items || []
    assetHistoryTotal.value = history.total ?? assetHistory.value.length
    if (detail.type === 'image') await loadAnnotationOverlays(String(asset.id))
  }
  catch (error) { if (isCurrent()) notifyError(error instanceof Error ? error.message : '素材详情加载失败') }
}

async function toggleAssetHistory() {
  if (assetHistoryLoading.value) return
  if (assetHistoryExpanded.value) { assetHistoryExpanded.value = false; return }
  const generation = assetDetailGeneration
  const assetId = detailId.value
  const isCurrent = () => generation === assetDetailGeneration && detailId.value === assetId
  assetHistoryLoading.value = true
  try {
    const items = [...assetHistory.value]
    let total = assetHistoryTotal.value
    let pageNumber = 2
    while (items.length < total) {
      const result = await api.assetHistory(String(assetId), pageNumber++)
      if (!isCurrent()) return
      if (!result.items.length) break
      items.push(...result.items)
      total = result.total ?? total
    }
    if (!isCurrent()) return
    assetHistory.value = items
    assetHistoryTotal.value = total
    assetHistoryExpanded.value = true
  } catch (error) { if (isCurrent()) notifyError(error instanceof Error ? error.message : '操作历史加载失败') }
  finally { if (isCurrent()) assetHistoryLoading.value = false }
}

function mapAsset(item:any, index:number):Asset {
  return {
    id:item.id, name:item.name, type:assetTypeLabels[item.type] || item.type,
    status:item.status || item.tags?.status || '', scene:item.tags?.scene || '', algorithm:item.tags?.algorithm || '',
    tone:['#9fb8c8','#2d4259','#d7a85a','#7e716d','#658b79'][index%5], mark:item.media?.extension || item.mime_type, remark:item.remark || '',
    createdAt:item.archived_at ? new Date(item.archived_at).toLocaleString('zh-CN') : item.created_at ? new Date(item.created_at).toLocaleString('zh-CN') : '时间未知',
    updatedAt:item.modified_at ? new Date(item.modified_at).toLocaleString('zh-CN') : item.created_at ? new Date(item.created_at).toLocaleString('zh-CN') : '时间未知',
    size:Number(item.size||0), preview_url:item.preview_url,
    tags:item.tags || {},
  }
}

function formatStorageSize(bytes:number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 GB'
  const units=['B','KB','MB','GB','TB','PB']
  const unit=Math.min(Math.floor(Math.log(bytes)/Math.log(1024)),units.length-1)
  const value=bytes/1024**unit
  return `${value>=100?value.toFixed(0):value.toFixed(1)} ${units[unit]}`
}

function openAdjacentAsset(offset:number) {
  const target=filtered.value[activeAssetIndex.value + offset]
  if (target) void openAsset(target)
}

function openAdjacentRelation(offset:number) {
  const target=relationHistory.value[activeRelationIndex.value + offset]
  if (target) void openRelationDetail(target)
}

function openMediaViewer() {
  if (activeAsset.value?.type === '图片' || activeAsset.value?.type === '视频') {
    pickerPreviewAsset.value = null
    mediaViewerZoom.value = 1
    mediaViewerAnnotations.value = true
    mediaViewerOpen.value = true
  }
}

function openAssociatedDataset(datasetId:string) {
  mediaViewerOpen.value=false
  detailId.value=null
  detailAsset.value=null
  setPage('datasets')
  datasetOpenRequest.value={id:datasetId,nonce:Date.now()}
}

function openAssetRelations() {
  const asset = activeAsset.value
  if (!asset?.relations?.length || !canViewMenu('relations')) return
  relationHistoryAssetId.value = String(asset.id)
  relationHistoryQuery.value = asset.name
  relationHistoryType.value = ''
  relationHistoryStatus.value = 'active'
  relationHistoryCreator.value = ''
  relationHistoryFrom.value = ''
  relationHistoryTo.value = ''
  relationPage.value = 1
  setPage('relations')
}

async function openProjectAsset(assetId:string) {
  setPage('library')
  try { await openAsset(mapAsset(await api.asset(assetId), 0)) }
  catch (error) { notifyError(error instanceof Error ? error.message : '素材详情加载失败') }
}

function relationOriginText(source:string) {
  return ({cvat_import:'导入（图片+标注）','filename-match':'自动关联',web:'手动创建','web-model':'模型关联',dataset:'数据集版本关联'} as Record<string,string>)[source] || source || '未记录'
}

async function openRelationDetail(item:any) {
  relationDetailId.value = item.id
  relationDetailData.value = item
  revokeReason.value = item.revokeReason || ''
  try {
    const detail = await api.relation(String(item.id))
    const loadMedia = async (asset:any) => {
      if (!asset || !['image','video'].includes(asset.type)) return asset
      try { return {...asset,...await api.asset(String(asset.id))} } catch { return asset }
    }
    const [sourceAsset,targetAsset] = await Promise.all([loadMedia(detail.source),loadMedia(detail.target)])
    relationDetailData.value = {...item,status:detail.status==='active'?'生效中':'已撤销',origin:relationOriginText(detail.provenance?.source),revokeReason:detail.revoke_reason || '',sourceAsset,targetAsset}
    revokeReason.value = detail.revoke_reason || ''
  } catch (error) { notifyError(error instanceof Error ? error.message : '关联详情加载失败') }
}

function openRelationMedia(asset:any) {
  if (!asset || !['image','video'].includes(asset.type)) return
  pickerPreviewAsset.value = {...asset,type:assetTypeLabels[asset.type] || asset.type}
  mediaViewerZoom.value = 1
  mediaViewerAnnotations.value = false
  mediaViewerOpen.value = true
}

async function openPickerMedia(item:any) {
  if (!['image','video'].includes(item.type)) return
  try {
    const detail = await api.asset(String(item.id))
    pickerPreviewAsset.value = {...item,...detail,type:assetTypeLabels[detail.type] || detail.type,preview_url:detail.preview_url || item.preview_url}
    mediaViewerZoom.value = 1
    mediaViewerAnnotations.value = false
    mediaViewerOpen.value = true
  } catch (error) { notifyError(error instanceof Error ? error.message : '原文件预览加载失败') }
}

function closeMediaViewer() {
  mediaViewerOpen.value = false
  pickerPreviewAsset.value = null
}

function changeMediaViewerZoom(step:number) {
  mediaViewerZoom.value = Math.min(4, Math.max(.25, Number((mediaViewerZoom.value + step).toFixed(2))))
}

async function loadAnnotationOverlays(assetId:string) {
  const generation = assetDetailGeneration
  const isCurrent = () => generation === assetDetailGeneration && String(detailId.value) === assetId
  annotationLoading.value = true
  try {
    const result = await api.annotationOverlays(assetId)
    if (!isCurrent()) return
    annotationSources.value = result.sources || []
    selectedAnnotationSourceId.value = annotationSources.value.find((source:any) => source.matched)?.annotation_asset_id || annotationSources.value[0]?.annotation_asset_id || ''
  } catch (error) {
    if (isCurrent()) notifyError(error instanceof Error ? error.message : '关联标注加载失败')
  } finally { if (isCurrent()) annotationLoading.value = false }
}

const activeAnnotationSource = computed(() => annotationSources.value.find((source:any) => source.annotation_asset_id === selectedAnnotationSourceId.value))
const detailMediaStyle = computed(() => {
  const width=Number(activeAsset.value?.media?.width || 0)
  const height=Number(activeAsset.value?.media?.height || 0)
  return width>0 && height>0 ? {aspectRatio:`${width} / ${height}`} : undefined
})
const originalMediaStyle = computed(() => {
  const width=Number(viewerAsset.value?.media?.width || 0)
  const height=Number(viewerAsset.value?.media?.height || 0)
  return width>0 && height>0 ? {width:`${width * mediaViewerZoom.value}px`,height:`${height * mediaViewerZoom.value}px`} : undefined
})
function annotationColor(_label:string) { return '#ef4444' }
function polygonPoints(points:Array<{x:number;y:number}>) { return points.map(point => `${point.x * 100},${point.y * 100}`).join(' ') }

async function openLineage(asset:any) {
  lineageRoot.value = asset
  lineageLoading.value = true
  page.value = 'lineage'
  detailId.value = null
  detailAsset.value = null
  try {
    const graph = await api.relationGraph(String(asset.id))
    lineageNodes.value = graph.nodes || []
    lineageMembersTruncated.value = Boolean(graph.members_truncated)
    lineageMemberTotal.value = Number(graph.member_total || 0)
    if (lineageMembersTruncated.value) notify(`该版本共 ${lineageMemberTotal.value} 项素材，图谱仅展示前 500 项`)
    lineageEdges.value = (graph.edges || []).map((edge:any)=>({...edge,relation:relationTypeLabels[edge.relation_type]||edge.relation_type,source:edge.source_name||edge.source_id,target:edge.target_name||edge.target_id,sourceType:assetTypeLabels[edge.source_type]||edge.source_type,targetType:assetTypeLabels[edge.target_type]||edge.target_type,operator:edge.created_by_name||'系统',createdAt:edge.created_at?new Date(edge.created_at).toLocaleString('zh-CN'):'时间未知',status:edge.status==='active'?'生效中':'已撤销',origin:edge.provenance?.source||'未记录'}))
  } catch (error) {
    notifyError(error instanceof Error ? error.message : '模型溯源加载失败')
    lineageNodes.value = []
    lineageEdges.value = []
    lineageMembersTruncated.value = false
    lineageMemberTotal.value = 0
  } finally { lineageLoading.value = false }
}

async function loadRelationPicker() {
  relationPickerLoading.value = true
  const lockedType = relationPickerContext.value === 'model' ? 'model' : ''
  const selectedType = lockedType || relationPickerType.value
  const pageSize = relationPickerPageSize.value === 0 ? 200 : relationPickerPageSize.value
  const params = new URLSearchParams({page:String(relationPickerPage.value),page_size:String(pageSize),sort:'created_at',direction:'desc',match:relationPickerMatch.value})
  if (relationPickerQuery.value.trim()) params.set('q', relationPickerQuery.value.trim())
  if (relationPickerNoTags.value) params.set('no_tags','true')
  if (selectedType && selectedType !== 'collection') params.append('asset_type',selectedType)
  relationPickerRules.value.filter(rule=>rule.value.trim()).forEach(rule=>params.append('tag',`${rule.tag}:${serializedFilterOperator(rule)}:${serializedFilterValue(rule)}`))
  try {
    if (selectedType === 'collection') {
      const result = await api.collections()
      const keyword = relationPickerQuery.value.trim().toLocaleLowerCase()
      const items = (result.items || []).filter((item:any) => !keyword || String(item.name || '').toLocaleLowerCase().includes(keyword) || String(item.description || '').toLocaleLowerCase().includes(keyword)).map((item:any)=>({...item,type:'snapshot',remark:item.description || ''}))
      relationPickerItems.value = items
      relationPickerTotal.value = items.length
      return
    }
    let result = await api.assets(params)
    if (relationPickerPageSize.value === 0 && result.total > 200) {
      const items=[...result.items]
      for(let pageNumber=2;pageNumber<=Math.ceil(result.total/200);pageNumber+=1){ params.set('page',String(pageNumber)); const next=await api.assets(params); items.push(...next.items) }
      result={...result,items}
    }
    relationPickerItems.value = result.items
    relationPickerTotal.value = result.total
  } catch (error) { notifyError(error instanceof Error ? error.message : '素材列表加载失败') }
  finally { relationPickerLoading.value = false }
}

function selectionForPickerContext(context:string) {
  if(context==='model') return selectedModel.value ? [selectedModel.value] : []
  return modelTargets.value
}

function isPickerItemSelf(item:any) {
  const id = String(item?.id || '')
  if (!id) return false
  if (relationPickerContext.value === 'model-target') return id === String(selectedModel.value?.id || '')
  if (relationPickerContext.value === 'model') return modelTargets.value.some(target => String(target.id) === id)
  return false
}

async function storePickerSelection() {
  const selectedItems=relationPickerSelection.value.filter(item=>!isPickerItemSelf(item))
  if(relationPickerContext.value==='model') {
    selectedModel.value=selectedItems[0] || null
    if (selectedModel.value) modelTargets.value=modelTargets.value.filter(item=>String(item.id)!==String(selectedModel.value.id))
    if (selectedModel.value && relationPickerOriginPage.value === 'lineage') await openLineage(selectedModel.value)
  }
  else modelTargets.value=selectedItems.filter(item=>String(item.id)!==String(selectedModel.value?.id))
  relationPickerOpen.value=false
}

function openAdvancedRelationPicker(context:typeof relationPickerContext.value) {
  relationPickerOriginPage.value=page.value
  relationPickerContext.value=context
  relationPickerQuery.value = ''
  relationPickerType.value = ''
  relationPickerNoTags.value=false
  relationPickerMatch.value='all'
  relationPickerRules.value=[]
  relationPickerPage.value = 1
  relationPickerPageSize.value=50
  relationPickerSelection.value=[...selectionForPickerContext(context)]
  relationPickerOpen.value = true
  void loadRelationPicker()
}

async function loadLineagePicker() {
  lineagePickerLoading.value = true
  const params = new URLSearchParams({page:String(lineagePickerPage.value),page_size:'20',sort:'created_at',direction:'desc'})
  params.append('asset_type', 'model')
  if (lineagePickerQuery.value.trim()) params.set('q', lineagePickerQuery.value.trim())
  try {
    const result = await api.assets(params)
    lineagePickerItems.value = result.items
    lineagePickerTotal.value = result.total
  } catch (error) { notifyError(error instanceof Error ? error.message : '模型列表加载失败') }
  finally { lineagePickerLoading.value = false }
}

function openLineagePicker() {
  openAdvancedRelationPicker('model')
}

function chooseLineageModel(item:any) {
  lineagePickerOpen.value = false
  void openLineage({...item,type:'模型',tone:'#2d4259',mark:item.media?.extension || item.mime_type || ''})
}

function addFilterRule() {
  filterRules.value.push({ id: nextRuleId++, tag:'status', operator:'contains', value:'' })
}

function removeFilterRule(id: number) {
  filterRules.value = filterRules.value.filter((rule) => rule.id !== id)
}

function resetFilters() {
  clearSelection()
  noTags.value = false
  matchMode.value = 'all'
  filterRules.value = []
  appliedMatchMode.value = 'all'
  appliedFilterRules.value = []
  selectedAssetTypes.value = []
  assetPage.value = 1
  void loadAssets()
}

function resetLibraryPage() {
  query.value = ''
  clearSelection()
  detailId.value = null
  detailAsset.value = null
  assetSort.value = 'created_at'
  assetDirection.value = 'desc'
  density.value = 'comfortable'
  resetFilters()
}

function selectedTagDefinition(key:string) {
  return tagDefinitions.value.find((tag:any) => tag.key === key)
}

function togglePickerItem(item:any) {
  if (isPickerItemSelf(item)) { notifyError('不能选择素材自身'); return }
  const id=String(item.id)
  if(relationPickerContext.value==='model') relationPickerSelection.value=[item]
  else relationPickerSelection.value=relationPickerSelectedIds.value.includes(id) ? relationPickerSelection.value.filter(asset=>String(asset.id)!==id) : [...relationPickerSelection.value,item]
}

function selectPickerPage() { relationPickerSelection.value=[...relationPickerSelection.value,...relationPickerItems.value.filter(item=>!isPickerItemSelf(item)&&!relationPickerSelectedIds.value.includes(String(item.id)))] }
function invertPickerPage() { const availableItems=relationPickerItems.value.filter(item=>!isPickerItemSelf(item)); const pageIds=new Set(availableItems.map(item=>String(item.id))); relationPickerSelection.value=[...relationPickerSelection.value.filter(item=>!pageIds.has(String(item.id))),...availableItems.filter(item=>!relationPickerSelectedIds.value.includes(String(item.id)))] }
function applyPickerFilters() { relationPickerSelection.value=[]; relationPickerPage.value=1; void loadRelationPicker() }
function addPickerRule() { relationPickerRules.value.push({id:nextRuleId++,tag:'status',operator:'equals',value:''}) }

function pickerFormat(item:any) {
  return item.media?.extension || (item.name?.includes('.') ? `.${item.name.split('.').pop()?.toLowerCase()}` : '') || assetTypeLabels[item.type] || item.type
}

function pickerTagsText(item:any) {
  return Object.values(item.tags || {}).flatMap(value => Array.isArray(value) ? value : [value]).filter(Boolean).join('、') || '—'
}

function selectedFilterDefinition(key:string) {
  return filterDefinitions.value.find((field:any) => field.key === key)
}
const filterFieldOptions = computed(() => filterDefinitions.value.map((field:any) => ({value:field.key,label:field.label,color:field.color})))
function filterValueOptions(rule:FilterRule) {
  const definition=selectedFilterDefinition(rule.tag)
  return [...(definition?.values || []).map((value:string) => ({value,label:value,color:definition?.color})),
    ...(definition?.free_input ? [{value:'__manual_input__',label:'输入其他值…',color:definition?.color}] : [])]
}
function serializedFilterOperator(rule:FilterRule) {
  return (useManualFilterInput(rule) || !selectedFilterDefinition(rule.tag)?.values?.length) && rule.tag !== 'remark' && !isTimeFilter(rule.tag)
    ? rule.operator === 'notContains' ? 'textNotContains' : 'textContains'
    : rule.operator
}

function useManualFilterInput(rule:FilterRule) {
  const definition=selectedFilterDefinition(rule.tag)
  return Boolean(definition?.free_input && (rule.manualInput || (rule.value && !definition.values?.includes(rule.value))))
}

function changeFilterValueChoice(rule:FilterRule,value:string) {
  if (value === '__manual_input__') {
    rule.manualInput=true
    rule.value=''
  } else {
    rule.manualInput=false
    rule.value=value
  }
}

function returnToFilterValues(rule:FilterRule) {
  rule.value=''
  rule.manualInput=false
}

function isTimeFilter(key:string) { return key === 'created_at' || key === 'updated_at' }

function localDateTimeValue(date = new Date()) {
  const offsetDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000)
  return offsetDate.toISOString().slice(0,19)
}

function nextDateTimeValue(value:string) {
  const timestamp = new Date(value).getTime()
  return Number.isFinite(timestamp) ? localDateTimeValue(new Date(timestamp + 1000)) : localDateTimeValue()
}

function serializedFilterValue(rule:FilterRule) {
  if (!isTimeFilter(rule.tag)) return rule.value.trim()
  const start = new Date(rule.value).toISOString()
  return rule.operator === 'between' ? `${start}|${new Date(rule.valueEnd || '').toISOString()}` : start
}

function changeRuleTag(rule:FilterRule) {
  rule.valueEnd = undefined
  rule.manualInput = false
  if (isTimeFilter(rule.tag)) {
    rule.operator = 'equals'
    rule.value = localDateTimeValue()
  } else {
    rule.value = ''
    rule.operator = 'contains'
  }
}

function changeRuleOperator(rule:FilterRule) {
  if (rule.operator === 'between') rule.valueEnd = nextDateTimeValue(rule.value || localDateTimeValue())
  else rule.valueEnd = undefined
}

function toggleAssetType(type:string) {
  clearSelection()
  selectedAssetTypes.value = selectedAssetTypes.value.includes(type)
    ? selectedAssetTypes.value.filter(item => item !== type)
    : [...selectedAssetTypes.value, type]
  assetPage.value = 1
  void loadAssets()
}

function applyAssetFilters() { clearSelection(); assetPage.value = 1; void loadAssets() }
function applyAdvancedFilters() {
  const invalidRange = filterRules.value.find(rule => rule.operator === 'between' && (!rule.valueEnd || new Date(rule.valueEnd).getTime() <= new Date(rule.value).getTime()))
  if (invalidRange) { notifyError('结束时间必须晚于开始时间'); return }
  appliedMatchMode.value=matchMode.value
  appliedFilterRules.value=filterRules.value.filter(rule=>rule.value.trim()).map(rule=>({...rule}))
  clearSelection()
  applyAssetFilters()
}
function changeAssetPage(page:number) { assetPage.value = page; void loadAssets() }

async function syncMyPermissions(showDialog=false) {
  try {
    const summary = await api.myPermissions()
    myPermissionSummary.value = summary
    currentUser.value = {
      ...(currentUser.value || {}), roles: [summary.role],
      menu_permissions: summary.menus.map((item:any)=>item.key),
      action_permissions: summary.actions.map((item:any)=>item.key),
    }
    if (!canViewMenu(page.value)) page.value = firstAllowedPage()
    if (showDialog) myPermissionsOpen.value = true
  } catch (error) {
    if (showDialog) notifyError(error instanceof Error ? error.message : '权限信息读取失败')
  }
}

async function login() {
  loginBusy.value = true
  loginError.value = ''
  try {
    const result = await api.login(loginUsername.value, loginPassword.value, loginRemember.value)
    currentUser.value = result.user
    restoreLibraryPreferences()
    await syncMyPermissions()
    page.value = firstAllowedPage()
    showLogin.value = false
    await loadCurrentPage()
    if (page.value !== 'library') void loadStorageStats()
    startJobPolling()
  } catch (error) {
    loginError.value = error instanceof Error ? error.message : '登录失败'
  } finally { loginBusy.value = false }
}

function resetAuthenticatedView() {
  currentUser.value = null
  page.value = 'library'
  assets.value = []
  assetTotal.value = 0
  assetFilteredTotal.value = 0
  untaggedTotal.value = 0
  assetTypeCounts.value = {image:0,video:0,annotation:0,model:0,archive:0,image_annotation:0,other:0}
  storageStats.value = {total:0,used:0,free:0}
  selected.value = []
  selectedSetId.value = ''
  selectedSetTotal.value = 0
  selectedSetExcluded.value = []
  detailId.value = null
  detailAsset.value = null
  annotationSources.value = []
  clearJobs()
  clearTrash()
  tagRows.value = []
  formatRows.value = []
  formatsLoaded.value = false
  savedViewRows.value = []
  relationHistory.value = []
  relationTotal.value = 0
  relationDetailId.value = null
  relationDetailData.value = null
  lineageRoot.value = null
  lineageNodes.value = []
  lineageEdges.value = []
  userRows.value = []
  clearAuditLogs()
  datasetOpenRequest.value = null
  datasetResumeDraft.value = null
  if (jobPoll !== null) window.clearTimeout(jobPoll)
  jobPoll = null
  showLogin.value = true
}

async function logout() {
  await api.logout()
  resetAuthenticatedView()
}

async function loadAssets() {
  if (!api.session()) return
  const generation = ++assetLoadGeneration
  demoState.value = 'loading'
  try {
    const assetsRequest = api.assets(assetListParams(assetPageSize.value===0?1:assetPage.value, effectiveAssetPageSize.value))
    const [result, views, stats, tags] = await Promise.all([assetsRequest, api.savedViews(), api.assetStats(), api.tags()])
    if (generation !== assetLoadGeneration) return
    assetFilteredTotal.value = result.total
    assetTotal.value = stats.total
    untaggedTotal.value = stats.untagged
    assetTypeCounts.value = stats.by_type
    applyStorageStats(stats.storage)
    tagRows.value = tags.items
    assets.value = result.items.map(mapAsset)
    assetAllCursor.value = assetPageSize.value===0 ? result.next_cursor||null : null
    demoState.value = result.items.length ? 'normal' : 'empty'
    savedViewRows.value = views.items
  } catch (error) {
    if (generation !== assetLoadGeneration) return
    demoState.value = 'error'
    notifyError(error instanceof Error ? error.message : '素材加载失败')
  }
}

function canDisplayMediaPreview(asset: Pick<Asset, 'type' | 'preview_url'> | null | undefined) {
  return Boolean(asset?.preview_url) && (asset?.type === '图片' || asset?.type === '视频')
}

function applySavedView(view:any) {
  clearSelection()
  const value = view.query || {}
  query.value = value.q || ''; noTags.value = Boolean(value.no_tags); matchMode.value = value.match || 'all'
  selectedAssetTypes.value = Array.isArray(value.asset_types) ? value.asset_types : []
  filterRules.value = (value.tags || []).map((rule:any) => ({...rule,id:nextRuleId++}))
  appliedMatchMode.value=matchMode.value
  appliedFilterRules.value=filterRules.value.filter(rule=>rule.value.trim()).map(rule=>({...rule}))
  const savedSort = view.sort?.[0]
  if (savedSort) {
    assetSort.value = Object.keys(savedSort)[0] || 'created_at'
    assetDirection.value = Object.values(savedSort)[0] === 'asc' ? 'asc' : 'desc'
  }
  assetPage.value = 1
  void loadAssets()
}

async function createCollection() {
  if (!selectedCount.value || !collectionName.value.trim()) { notifyError('请填写名称并选择素材'); return }
  try {
    await api.createCollection({name:collectionName.value.trim(),description:collectionDescription.value,...selectedPayload(),freeze:collectionFreeze.value})
    collectionOpen.value=false; collectionName.value=''; collectionDescription.value=''
    notify(collectionFreeze.value ? '已创建不可变数据集快照' : '已创建素材集合')
  } catch (error) { notifyError(error instanceof Error ? error.message : '创建集合失败') }
}

function chooseFile(event: Event) {
  const input = event.target as HTMLInputElement
  const incoming = Array.from(input.files || [])
  const merged = new Map(uploadFiles.value.map(file => [uploadFileKey(file), file]))
  incoming.forEach(file => merged.set(uploadFileKey(file), file))
  uploadFiles.value = Array.from(merged.values())
  incoming.forEach(file => { uploadTypeOverrides.value[uploadFileKey(file)] = detectAssetType(file) })
  incoming.forEach(file => {
    const resumable = resumableUploads.value.find(item => item.filename === file.name && Number(item.size) === file.size)
    if (resumable) {
      uploadTypeOverrides.value[uploadFileKey(file)] = resumable.asset_type
      localStorage.setItem(`cv-archive-upload:${uploadFileKey(file)}`, resumable.upload_session_id)
    }
  })
  input.value = ''
  uploadError.value = ''
  uploadConflictResult.value = null
}

const uploadTypeLabels:Record<string,string> = {image:'图片',video:'视频',annotation:'标注',model:'模型',archive:'压缩文件',image_annotation:'图片+标注',other:'其他'}
function detectAssetType(file:File) {
  const extension = `.${file.name.split('.').pop()?.toLowerCase() || ''}`
  const configured = formatRows.value.find(row => (row.extensions || []).includes(extension))
  return configured?.asset_type || ''
}
function resolvedUploadType(file:File) { return uploadTypeOverrides.value[uploadFileKey(file)] || detectAssetType(file) || '' }
function uploadTypeStatus(file:File) {
  const detected = detectAssetType(file)
  const selected = resolvedUploadType(file)
  if (!selected) return '类型未识别'
  if (selected === 'image_annotation') return '支持图片与标注配对，或按图片目录匹配已有标签值'
  return detected === selected ? `自动识别为${uploadTypeLabels[selected]}` : `已调整为${uploadTypeLabels[selected]}`
}
async function removeUploadFile(file:File) {
  const storageKey = `cv-archive-upload:${uploadFileKey(file)}`
  const sessionId = localStorage.getItem(storageKey)
  if (sessionId) {
    await api.cancelUploadSession(sessionId).catch(()=>undefined)
    localStorage.removeItem(storageKey)
  }
  uploadFiles.value = uploadFiles.value.filter(item => uploadFileKey(item) !== uploadFileKey(file))
  delete uploadTypeOverrides.value[uploadFileKey(file)]
  uploadConflictResult.value = null
}
async function loadResumableUploads() {
  resumableUploadsLoading.value = true
  try { resumableUploads.value = (await api.resumableUploads()).items || [] }
  catch { resumableUploads.value = [] }
  finally { resumableUploadsLoading.value = false }
}
function openUpload() {
  if (uploadBusy.value) { uploadOpen.value = true; return }
  void loadFormats()
  uploadFiles.value = []; uploadTypeOverrides.value = {}; uploadTags.value={}; uploadError.value = ''; uploadConflictResult.value = null; uploadProgress.value = 0; uploadCompleted.value = 0; uploadPaused.value = false; uploadOpen.value = true
  void loadResumableUploads()
}

function hideUpload() { uploadOpen.value = false }
function showBackgroundUpload() { uploadOpen.value = true }

async function cancelResumableUpload(item:any) {
  await api.cancelUploadSession(item.upload_session_id)
  resumableUploads.value = resumableUploads.value.filter(row => row.upload_session_id !== item.upload_session_id)
  notify('未完成上传已取消')
}

function pauseUpload() {
  uploadPauseController.pause()
}

function resumeUpload() {
  uploadPauseController.resume()
}

async function uploadRequest(url:string, body:Blob|File, failureMessage:string) {
  await uploadPauseController.request(
    signal => fetch(url, {method:'PUT',body,signal}),
    failureMessage,
  )
}

async function uploadRequestFiles(nameConflict:'reject'|'overwrite'|'rename' = 'reject') {
  return Promise.all(uploadFiles.value.map(async file => ({filename:file.name,size:file.size,mime_type:file.type || 'application/octet-stream',asset_type:resolvedUploadType(file),sha256:await uploadFileHash(file),name_conflict:nameConflict})))
}

async function uploadAsset() {
  if (!uploadFiles.value.length) { uploadError.value = '请选择文件'; return }
  const unresolved = uploadFiles.value.filter(file => !resolvedUploadType(file))
  if (unresolved.length) { uploadError.value = `请为 ${unresolved.map(file=>file.name).join('、')} 选择资产类型`; return }
  uploadConflictChecking.value = true
  uploadError.value = ''
  try {
    const result = await api.checkUploadConflicts(await uploadRequestFiles())
    uploadConflictResult.value = result.total ? result : null
    uploadConflictExpanded.value = ''
    if (result.total) return
  } catch (error) {
    uploadError.value = error instanceof Error ? error.message : '重名文件检查失败'
    return
  } finally { uploadConflictChecking.value = false }
  await performUpload('reject')
}

async function performUpload(nameConflict:'reject'|'overwrite'|'rename') {
  const overwriteTargets = new Map<string,string>(
    nameConflict === 'overwrite'
      ? (uploadConflictResult.value?.items || []).filter((item:any)=>item.overwrite_target_id).map((item:any)=>[
          uploadFileKey(uploadFiles.value[item.index]), String(item.overwrite_target_id),
        ])
      : [],
  )
  uploadConflictResult.value = null
  uploadBusy.value = true; uploadPaused.value = false; uploadProgress.value = 0; uploadCompleted.value = 0; uploadError.value = ''
  const files = [...uploadFiles.value]
  try {
    let completed = 0
    const result = await transferUploads(files, {
      nameConflict, overwriteTargets, resolvedUploadType,
      tags: () => ({...uploadTags.value}), uploadRequest,
      onCompleted: () => {
        completed += 1
        uploadCompleted.value = completed
        uploadProgress.value = Math.round((completed / files.length) * 100)
      },
    })
    if (files.length > 1) showBatchResult('批量上传结果', {
      succeeded_count:result.succeeded, failed_count:result.failed.length, details:result.details,
    })
    if (result.failed.length) {
      uploadFiles.value = result.failed.map(item => item.file)
      uploadError.value = result.failed.map(item => `${item.file.name}：${item.message}`).join('；')
      notify(`已上传 ${result.succeeded} 个，失败 ${result.failed.length} 个`, 'error')
    } else {
      uploadOpen.value = false; uploadFiles.value = []; uploadTypeOverrides.value = {}; uploadTags.value={}; uploadConflictResult.value = null
      notify(result.hasDatasetPackage ? `已上传 ${result.succeeded} 个文件，压缩包正在后台导入` : `已上传 ${result.succeeded} 个文件，正在生成预览`)
    }
    await loadAssets()
  } catch (error) { uploadError.value = error instanceof Error ? error.message : '批量上传失败' }
  finally { resumeUpload(); uploadBusy.value = false; void loadResumableUploads() }
}
onMounted(async () => {
  if (!await api.restoreSession()) return
  currentUser.value = api.session()?.user || null
  restoreLibraryPreferences()
  await syncMyPermissions()
  page.value = firstAllowedPage()
  showLogin.value = false
  await loadCurrentPage()
  if (page.value !== 'library') void loadStorageStats()
  await checkServiceHealth()
  serviceHealthTimer = window.setInterval(checkServiceHealth, 15000)
})

async function loadRelations() {
  if (!api.session()) return
  try {
    const filters:Record<string,string>={}
    if(relationHistoryAssetId.value) filters.asset_id=relationHistoryAssetId.value
    else if(relationHistoryQuery.value.trim()) filters.q=relationHistoryQuery.value.trim()
    if(relationHistoryType.value) filters.relation_type=relationHistoryType.value
    if(relationHistoryStatus.value) filters.status=relationHistoryStatus.value
    if(relationHistoryCreator.value.trim()) filters.created_by=relationHistoryCreator.value.trim()
    if(relationHistoryFrom.value) filters.created_from=new Date(relationHistoryFrom.value).toISOString()
    if(relationHistoryTo.value) filters.created_to=new Date(relationHistoryTo.value).toISOString()
    const result = await api.relations(relationPage.value, relationPageSize.value,filters)
    relationTotal.value = result.total
    relationHistory.value = result.items.map((item:any) => ({
      id:item.id, source:item.source_name || item.source_id, relation:relationTypeLabels[item.relation_type] || item.relation_type,
      target:item.target_name || item.target_id, operator:item.created_by_name || '系统', createdAt:new Date(item.created_at).toLocaleString('zh-CN'),
      status:item.status === 'active' ? '生效中' : '已撤销', sourceType:assetTypeLabels[item.source_type] || (item.source_type === 'snapshot' ? '数据集' : '资产'), targetType:assetTypeLabels[item.target_type] || (item.target_type === 'snapshot' ? '数据集' : '资产'),
      origin:relationOriginText(item.provenance?.source), revokeReason:item.revoke_reason || '',
      sourceId:item.source_id, targetId:item.target_id,
    }))
  } catch (error) { notifyError(error instanceof Error ? error.message : '关联记录加载失败') }
}

function openSaveView() {
  const now = new Date()
  const pad = (value:number) => String(value).padStart(2, '0')
  const stamp = `${now.getFullYear()}${pad(now.getMonth()+1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  editingViewId.value = null
  savedViewName.value = `筛选视图-${stamp}`
  savedViewScope.value = 'private'
  savedViewOpen.value = true
}

function openRenameView(view:any) {
  editingViewId.value = String(view.id)
  savedViewName.value = view.name
  savedViewScope.value = view.shared_scope || (view.shared ? 'team' : 'private')
  savedViewOpen.value = true
}

async function saveCurrentView() {
  if (!savedViewName.value.trim()) { notifyError('请输入视图名称'); return }
  try {
    if (editingViewId.value) await api.updateSavedView(editingViewId.value, {name:savedViewName.value.trim(),shared_scope:savedViewScope.value})
    else await api.createSavedView({name:savedViewName.value.trim(),query:{q:query.value,no_tags:noTags.value,match:appliedMatchMode.value,asset_types:selectedAssetTypes.value,tags:appliedFilterRules.value},sort:[{[assetSort.value]:assetDirection.value}],fields:[],shared_scope:savedViewScope.value})
    savedViewOpen.value = false
    notify(editingViewId.value ? '视图名称已修改' : '已保存当前筛选视图')
    await loadAssets()
  } catch (error) { notifyError(error instanceof Error ? error.message : '保存视图失败') }
}

function removeSavedView(id:string, name:string) {
  askConfirmation(`确定要删除保存视图“${name}”吗？`, async () => {
    await api.deleteSavedView(id); notify('保存视图已删除'); await loadAssets()
  })
}

async function exportSelected() {
  if (!selectedCount.value) return
  exportBusy.value = true
  try {
    exportSelection.value = selectedPayload()
    exportSelectedCount.value = selectedCount.value
    const preview = await api.previewExportAnnotations(exportSelection.value)
    exportAnnotationCount.value = preview.annotation_count
    exportAnnotationChoice.value = 'exclude'
    exportOpen.value = true
  } catch (error) { notifyError(error instanceof Error ? error.message : '检查关联标注失败') }
  finally { exportBusy.value = false }
}

async function confirmAssetExport() {
  if (exportBusy.value || !exportOpen.value) return
  exportBusy.value = true
  try {
    const current = new Date()
    const part = (value:number) => String(value).padStart(2, '0')
    const timestamp = `${current.getFullYear()}${part(current.getMonth()+1)}${part(current.getDate())}_${part(current.getHours())}${part(current.getMinutes())}${part(current.getSeconds())}`
    await api.createExport({name:`素材导出_${timestamp}`,...exportSelection.value,include_annotations:exportAnnotationChoice.value==='include'})
    exportOpen.value = false
    notify('导出任务已加入任务中心')
  } catch (error) { notifyError(error instanceof Error ? error.message : '创建导出任务失败') }
  finally { exportBusy.value = false }
}

watch([page, relationWorkflow, () => currentUser.value?.id], () => {
  if (autoRelationRequest) closeRelationPreview()
})

function closeRelationPreview() {
  if (relationSubmitting.value) return
  autoRelationRequest?.abort()
  relationPreviewOpen.value = false
}

async function previewAutoRelations() {
  if (autoRelationLoading.value || relationPreviewOpen.value || relationSubmitting.value) return
  const request = new AbortController()
  autoRelationRequest = request
  autoRelationLoading.value = true
  relationPreview.value = null
  relationPreviewKind.value = 'auto'
  relationPreviewOpen.value = true
  try {
    const result = await api.previewAnnotationMatches({ diagnostic_limit:100, unlinked_only:true }, request.signal)
    if (request.signal.aborted) return
    relationPreview.value = result
    autoRelationSubmission = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
  } catch (error) {
    if (!request.signal.aborted) {
      relationPreviewOpen.value = false
      notifyError(error instanceof Error ? error.message : '自动匹配预览失败')
    }
  } finally {
    autoRelationRequest = null
    autoRelationLoading.value = false
  }
}

async function resetRelationHistoryFilters() {
  relationHistoryQuery.value = ''
  relationHistoryAssetId.value = ''
  relationHistoryType.value = ''
  relationHistoryStatus.value = ''
  relationHistoryCreator.value = ''
  relationHistoryFrom.value = ''
  relationHistoryTo.value = ''
  relationPage.value = 1
  await loadRelations()
}

async function previewModelRelations() {
  if(!selectedModel.value||!relationVersionId.value){ notifyError('请先选择模型和数据集版本'); return }
  try { relationPreview.value=await api.previewRelations({relations:[{source_id:String(selectedModel.value.id),target_id:relationVersionId.value,relation_type:'trained_on',provenance:{source:'dataset',dataset_id:relationDatasetId.value,dataset_version_id:relationVersionId.value}}]}); relationPreviewKind.value='general'; relationPreviewOpen.value=true }
  catch(error){ notifyError(error instanceof Error?error.message:'模型关系预览失败') }
}

function openLineageItem(item:any) {
  if (item.edge?.derived) {
    const asset=lineageNodeMap.value.get(String(item.id))
    if (asset) void openAsset(mapAsset(asset,0))
    return
  }
  void openRelationDetail(item.edge)
}

function openLineageEdge(edge:any) {
  if (edge.derived) {
    const asset=lineageNodeMap.value.get(String(edge.target_id))
    if (asset) void openAsset(mapAsset(asset,0))
    return
  }
  void openRelationDetail(edge)
}

async function loadRelationDatasets(reset=true) {
  if (relationDatasetLoading.value) return
  if (reset) {
    relationDatasetPage.value=1
    relationDatasets.value=[]
    relationDatasetTotal.value=0
  }
  relationDatasetLoading.value=true
  try {
    const result=await api.datasetOptions(relationDatasetPage.value,relationDatasetPageSize)
    const existing=new Set(relationDatasets.value.map((item:any)=>String(item.id)))
    relationDatasets.value=[...relationDatasets.value,...result.items.filter(item=>!existing.has(String(item.id)))]
    relationDatasetTotal.value=result.total
  }
  catch(error){ notifyError(error instanceof Error?error.message:'数据集加载失败') }
  finally{ relationDatasetLoading.value=false }
}

async function loadMoreRelationDatasets() {
  if(relationDatasetLoading.value||relationDatasets.value.length>=relationDatasetTotal.value)return
  relationDatasetPage.value+=1
  await loadRelationDatasets(false)
}

function loadMoreRelationDatasetsOnScroll(event:Event) {
  const element=event.currentTarget as HTMLElement
  if(element.scrollHeight-element.scrollTop-element.clientHeight<32)void loadMoreRelationDatasets()
}

function resetRelationModel() {
  selectedModel.value=null
  relationPreview.value=null
  relationPreviewOpen.value=false
}

function resetRelationDataset() {
  relationDatasetId.value=''
  relationVersionId.value=''
  relationVersions.value=[]
  relationSelectOpen.value=''
  relationPreview.value=null
  relationPreviewOpen.value=false
}

function closeAssetDetail() {
  assetDetailGeneration++
  mediaViewerOpen.value=false
  modelParametersAssetId.value=null
  detailId.value=null
  detailAsset.value=null
}

function closeRelationDetail() {
  relationDetailId.value=null
  relationDetailData.value=null
}

function closeTopDialog() {
  if (permissionImpactOpen.value && !permissionImpactBusy.value) return closePermissionImpact()
  if (mediaViewerOpen.value) return closeMediaViewer()
  if (confirmOpen.value) {
    if (!confirmBusy.value) cancelConfirmation()
    return
  }
  if (modelParametersAssetId.value) { modelParametersDialog.value?.requestClose(); return }
  if (activeAsset.value) return closeAssetDetail()
  if (activeRelation.value) return closeRelationDetail()
  if (relationPreviewOpen.value) { closeRelationPreview(); return }
  if (relationPickerOpen.value) { relationPickerOpen.value=false; return }
  if (formatOpen.value) { formatOpen.value=false; return }
  if (userOpen.value) { userOpen.value=false; return }
  if (tagOpen.value) { tagOpen.value=false; return }
  if (savedViewOpen.value) { savedViewOpen.value=false; return }
  if (batchResultOpen.value) { batchResultOpen.value=false; return }
  if (collectionOpen.value) { collectionOpen.value=false; return }
  if (exportOpen.value && !exportBusy.value) { exportOpen.value=false; return }
  if (batchTagOpen.value) { batchTagOpen.value=false; return }
  if (uploadOpen.value && !uploadBusy.value) uploadOpen.value=false
}

function navigateOpenDetail(direction:-1|1) {
  if (activeAsset.value) {
    if ((direction < 0 && !hasPreviousAsset.value) || (direction > 0 && !hasNextAsset.value)) return false
    openAdjacentAsset(direction)
    return true
  }
  if (activeRelation.value) {
    if ((direction < 0 && !hasPreviousRelation.value) || (direction > 0 && !hasNextRelation.value)) return false
    openAdjacentRelation(direction)
    return true
  }
  return false
}

useDialogAccessibility(openDialogCount, closeTopDialog, navigateOpenDetail)

async function changeRelationDataset() {
  relationVersionId.value=''
  relationVersions.value=[]
  if (!relationDatasetId.value) return
  try { relationVersions.value=(await api.datasetVersions(relationDatasetId.value)).items }
  catch(error){ notifyError(error instanceof Error?error.message:'数据集版本加载失败') }
}

async function confirmRelationPreview() {
  if (relationSubmitting.value || autoRelationLoading.value) return
  const ready=relationPreview.value?.ready || []
  if(!ready.length){ notifyError('没有可以建立的关系'); return }
  relationSubmitting.value=true
  try {
    if (relationPreviewKind.value === 'auto') {
      const pairs = ready.map((item:any) => ({source_id:String(item.source.id),target_id:String(item.target.id)}))
      const batchSize = 30000
      for (let offset = 0; offset < pairs.length; offset += batchSize) {
        await api.queueAnnotationLinks(`${autoRelationSubmission}:${offset / batchSize}`, pairs.slice(offset, offset + batchSize))
      }
      relationPreviewOpen.value = false
      notify(canViewMenu('downloads') ? '正在后台关联标注，可在任务中心查看进度' : '正在后台关联标注，可离开当前页面')
      if (canViewMenu('downloads')) void loadJobs()
      return
    }
    const result = await api.createRelations({relations:ready.map((item:any)=>item.relation)})
    notify(`已建立 ${result.succeeded.length} 条关系，${result.failed.length} 条未建立`)
    relationPreviewOpen.value=false
    if(relationWorkflow.value==='model') relationVersionId.value=''
    await loadRelations()
  } catch(error){ notifyError(error instanceof Error?error.message:'建立关系失败') }
  finally{ relationSubmitting.value=false }
}


function previewDatasetExport() { void loadJobs() }

function startJobPolling() {
  if (jobPoll !== null) window.clearTimeout(jobPoll)
  const poll = async () => {
    if (!api.session()) { jobPoll = null; return }
    if (page.value === 'downloads') await loadJobs()
    if (page.value === 'library' && assets.value.some(asset => ['queued','processing'].includes(asset.status))) {
      const detailStatus = detailAsset.value?.status
      const detailAssetId = detailAsset.value?.id
      await loadAssets()
      const refreshed = assets.value.find(asset => asset.id === detailAssetId)
      if (refreshed && refreshed.status !== detailStatus) await openAsset(refreshed)
    }
    jobPoll = window.setTimeout(poll, jobPollDelay({page:page.value,jobs:jobRows.value,assets:assets.value}))
  }
  jobPoll = window.setTimeout(poll, jobPollDelay({page:page.value,jobs:jobRows.value,assets:assets.value}))
}

async function overwriteUploadFiles() {
  const targets = [...new Set((uploadConflictResult.value?.items || [])
    .map((item:any)=>item.overwrite_target_id).filter(Boolean).map(String))]
  if (!targets.length) return
  try {
    const impact = await api.previewAssetUsage({asset_ids:targets})
    askConfirmation('覆盖原文件会保留素材 ID 和关联关系；历史版本快照不变。请核对使用影响后确认。',
      () => performUpload('overwrite'), impact)
  } catch (error) { notifyError(error instanceof Error?error.message:'使用影响查询失败') }
}

function openUploadConflictAsset(item:any, index:number) {
  void openAsset(mapAsset(item, index))
}

function showDetailScrollbar() {
  detailSheetScrolling.value = true
  if (detailScrollTimer !== null) window.clearTimeout(detailScrollTimer)
  detailScrollTimer = window.setTimeout(() => {
    detailSheetScrolling.value = false
    detailScrollTimer = null
  }, 700)
}

function showRelationPreviewScrollbar() {
  relationPreviewScrolling.value = true
  if (relationPreviewScrollTimer !== null) window.clearTimeout(relationPreviewScrollTimer)
  relationPreviewScrollTimer = window.setTimeout(() => {
    relationPreviewScrolling.value = false
    relationPreviewScrollTimer = null
  }, 700)
}

function showTransientScrollbar(event: Event) {
  const target = event.target
  if (!(target instanceof HTMLElement)) return
  target.classList.add('is-scrolling')
  const previousTimer = transientScrollbarTimers.get(target)
  if (previousTimer !== undefined) window.clearTimeout(previousTimer)
  const timer = window.setTimeout(() => {
    target.classList.remove('is-scrolling')
    transientScrollbarTimers.delete(target)
  }, 700)
  transientScrollbarTimers.set(target, timer)
}

function showPageScrollbar() {
  document.documentElement.classList.add('is-scrolling')
  if (pageScrollbarTimer !== null) window.clearTimeout(pageScrollbarTimer)
  pageScrollbarTimer = window.setTimeout(() => {
    document.documentElement.classList.remove('is-scrolling')
    pageScrollbarTimer = null
  }, 700)
}

onMounted(() => window.addEventListener('scroll', showPageScrollbar, { passive: true }))

onBeforeUnmount(() => {
  if (jobPoll !== null) window.clearTimeout(jobPoll)
  if (serviceHealthTimer !== null) window.clearInterval(serviceHealthTimer)
  if (detailScrollTimer !== null) window.clearTimeout(detailScrollTimer)
  if (relationPreviewScrollTimer !== null) window.clearTimeout(relationPreviewScrollTimer)
  for (const timer of transientScrollbarTimers.values()) window.clearTimeout(timer)
  transientScrollbarTimers.clear()
  window.removeEventListener('scroll', showPageScrollbar)
  if (pageScrollbarTimer !== null) window.clearTimeout(pageScrollbarTimer)
  document.documentElement.classList.remove('is-scrolling')
})


async function loadTags() {
  try { tagRows.value = (await api.tags()).items }
  catch (error) { notifyError(error instanceof Error ? error.message : '标签加载失败') }
}

async function createTag() {
  try {
    if (!/^#[0-9a-fA-F]{6}$/.test(newTag.value.color)) { notifyError('颜色值必须是 6 位十六进制颜色，例如 #2fa783'); return }
    const values=tagValueRows.value.map(item=>item.value.trim())
    if (values.some(value=>!value)) { notifyError('标签值不能为空'); return }
    if (new Set(values.map(value=>value.toLocaleLowerCase())).size !== values.length) { notifyError('标签值不能重复'); return }
    const body = {name:newTag.value.name.trim(),remark:newTag.value.remark.trim(),values,color:newTag.value.color,asset_types:[],free_input:newTag.value.free_input}
    if (editingTagKey.value) await api.updateTag(editingTagKey.value, body)
    else await api.createTag({...body,key:`tag_${crypto.randomUUID().replaceAll('-','')}`})
    tagOpen.value=false; editingTagKey.value=null; tagValueRows.value=[]; newTag.value={name:'',key:'',remark:'',values:'',color:'#64748b',free_input:false}; notify('标签字段已保存'); await loadTags()
  } catch (error) { notifyError(error instanceof Error ? error.message : '创建标签失败') }
}

function setTagValueRows(values:string[]) { tagValueRows.value=values.map(value=>({id:nextTagValueId++,value,editing:false})) }
function addTagValue() { tagValueRows.value.push({id:nextTagValueId++,value:'',editing:true}) }
function removeTagValue(id:number) {
  const row = tagValueRows.value.find(item => item.id === id)
  askConfirmation(`确定要删除标签值“${row?.value || '未命名'}”吗？`, () => {
    tagValueRows.value=tagValueRows.value.filter(item=>item.id!==id)
  })
}
function toggleTagValueEdit(row:{id:number;value:string;editing:boolean}) { row.editing=!row.editing }
function applyPickerColor() { newTag.value.color=tagPickerColor.value }
function openNewTag() { editingTagKey.value=null; newTag.value={name:'',key:'',remark:'',values:'',color:'#64748b',free_input:false}; tagPickerColor.value='#64748b'; setTagValueRows([]); tagOpen.value=true }
function openEditTag(tag:any) { editingTagKey.value=tag.key; newTag.value={name:tag.name,key:tag.key,remark:tag.remark || '',values:'',color:tag.color || '#64748b',free_input:Boolean(tag.free_input)}; tagPickerColor.value=tag.color || '#64748b'; setTagValueRows(tag.values||[]); tagOpen.value=true }

async function openProjectTag(draft:any) {
  if (!canViewMenu('tags') || !can('tag_manage')) { notifyError('当前账号无标签管理权限'); return }
  if (!tagRows.value.some((tag:any) => tag.key === 'project')) await loadTags()
  const project = tagRows.value.find((tag:any) => tag.key === 'project')
  if (!project) { notifyError('项目标签不存在，请联系管理员'); return }
  datasetResumeDraft.value = draft
  setPage('tags')
  openEditTag(project)
}

function removeTag(key:string, name:string) {
  askConfirmation(`确定要删除标签“${name}”吗？`, async () => {
    await api.deleteTag(key); notify('标签字段已删除'); await loadTags()
  })
}

async function deleteSelectedAssets() {
  if (!selectedCount.value) return
  const payload = selectedPayload()
  let impact:any
  try { impact = await api.previewAssetUsage(payload) }
  catch (error) { notifyError(error instanceof Error?error.message:'使用影响查询失败'); return }
  askConfirmation(`确定要删除${selectedCount.value}项吗？其中共${impact.affected_count}项存在关联关系。`, async () => {
    let result:any
    try { result = await api.batchDelete({...payload, confirm_linked:deleteConfirmationStage.value===2}) }
    catch (error) {
      if (error instanceof Error && error.message.includes('素材关联关系已变化')) {
        const currentImpact = await api.previewAssetUsage(payload)
        confirmUsageImpact.value = currentImpact
        confirmMessage.value = `确定要删除${selectedCount.value}项吗？其中共${currentImpact.affected_count}项存在关联关系。`
        deleteConfirmationStage.value = 1
      }
      throw error
    }
    showBatchResult('批量删除结果', result)
    clearSelection()
    detailId.value = null; detailAsset.value = null
    const failedMessage = [...new Set(result.failed.map((item:any) => item.message || item.code))].join('；')
    const successCount=result.succeeded_count ?? result.succeeded.length
    const failedCount=result.failed_count ?? result.failed.length
    notify(failedCount ? `已移入回收站 ${successCount} 项，${failedCount} 项失败：${failedMessage}` : `已将 ${successCount} 项素材移入回收站`, failedCount ? 'error' : 'success')
    await loadAssets()
  }, impact)
  deleteConfirmationStage.value = 1
}

function assetTagValues(asset:any) {
  return assetTagEntries(asset).slice(0,2).map(tag => tag.value)
}

function assetTagEntries(asset:any) {
  return Object.entries(asset.tags || {}).flatMap(([key,raw]) => {
    const values = Array.isArray(raw) ? raw : [raw]
    const definition = tagRows.value.find((tag:any) => tag.key === key)
    const label = definition?.name || key
    const color = definition?.color || '#64748b'
    return values.filter(Boolean).map(value => ({key,label,value:String(value),color}))
  })
}

async function saveAssetRemark() {
  if (!activeAsset.value || remarkSaving.value) return
  const generation = assetDetailGeneration
  const assetId = activeAsset.value.id
  remarkSaving.value = true
  try {
    const updated = await api.updateAssetRemark(String(assetId), remarkDraft.value)
    if (generation === assetDetailGeneration && detailId.value === assetId && detailAsset.value) {
      detailAsset.value = {...detailAsset.value,remark:updated.remark || '',updatedAt:updated.modified_at ? new Date(updated.modified_at).toLocaleString('zh-CN') : detailAsset.value.updatedAt}
    }
    notify('备注已保存')
    await loadAssets()
  } catch (error) { notifyError(error instanceof Error ? error.message : '备注保存失败') }
  finally { remarkSaving.value = false }
}

async function removeAssetTag(key:string, value:string) {
  if (!activeAsset.value) return
  try {
    await api.batchTags({asset_ids:[String(activeAsset.value.id)],set_tags:{},remove_tags:[],remove_tag_values:{[key]:[value]}})
    notify('标签已删除')
    const current = assets.value.find(asset => String(asset.id) === String(activeAsset.value?.id)) || activeAsset.value
    await loadAssets()
    await openAsset(current)
  } catch (error) { notifyError(error instanceof Error ? error.message : '删除标签失败') }
}

function processingStatusText(status:string) {
  return ({queued:'等待处理',processing:'处理中',ready:'已完成',failed:'处理失败',archived:'已删除'} as Record<string,string>)[status] || status || '状态未知'
}

function roleText(role:string) { return roleLabels[role] || role }
function userRoleText(user:any) {
  if (user.role_template_id) return permissionTemplates.value.find(item=>String(item.id)===String(user.role_template_id))?.name || '自定义角色'
  return (user.roles||[]).map(roleText).join('、')
}
function userStatusText(status:string) { return userStatusLabels[status] || status }


async function loadAdmin() {
  try {
    const [users,roles] = await Promise.all([api.users(),api.roles()])
    userRows.value=users.items
    roleDefinitions.value=roles.items||[]
    menuDefinitions.value=roles.menus
    roleMenuPermissions.value=Object.fromEntries(roles.items.map((role:any)=>[role.key,role.menu_permissions]))
    actionDefinitions.value=roles.actions
    roleActionPermissions.value=Object.fromEntries(roles.items.map((role:any)=>[role.key,role.action_permissions]))
    permissionTemplates.value=roles.templates||[]
  }
  catch (error) { notifyError(error instanceof Error ? error.message : '管理数据加载失败') }
}

async function loadRoles() {
  try {
    const roles=await api.roles()
    roleDefinitions.value=roles.items||[]
    menuDefinitions.value=roles.menus
    roleMenuPermissions.value=Object.fromEntries(roles.items.map((role:any)=>[role.key,role.menu_permissions]))
    actionDefinitions.value=roles.actions
    roleActionPermissions.value=Object.fromEntries(roles.items.map((role:any)=>[role.key,role.action_permissions]))
    permissionTemplates.value=roles.templates||[]
  } catch (error) { notifyError(error instanceof Error ? error.message : '角色数据加载失败') }
}

function openNewRoleTemplate() {
  editingRoleTemplateId.value=null
  editingFixedRoleKey.value=null
  roleTemplateDraft.value={name:'',description:'',menu_permissions:['overview','library'],action_permissions:[]}
  roleEditorOpen.value=true
}
function openEditRoleTemplate(template:any) {
  editingRoleTemplateId.value=template.id?String(template.id):`fixed:${template.key}`
  editingFixedRoleKey.value=template.id?null:String(template.key)
  roleTemplateDraft.value={name:template.name,description:template.description||'',menu_permissions:[...template.menu_permissions],action_permissions:[...template.action_permissions]}
  roleEditorOpen.value=true
}
function roleTemplateMenuEnabled(menu:Page) { return roleTemplateDraft.value.menu_permissions.includes(menu) }
function toggleRoleTemplateMenu(menu:Page) {
  const enabled=roleTemplateMenuEnabled(menu)
  roleTemplateDraft.value.menu_permissions=enabled?roleTemplateDraft.value.menu_permissions.filter(item=>item!==menu):[...roleTemplateDraft.value.menu_permissions,menu]
  if (!enabled) {
    const menuActions=actionDefinitions.value.filter(action=>action.menu===menu).map(action=>action.key)
    roleTemplateDraft.value.action_permissions=[...new Set([...roleTemplateDraft.value.action_permissions,...menuActions])]
  }
  roleTemplateDraft.value.action_permissions=roleTemplateDraft.value.action_permissions.filter(key=>roleTemplateDraft.value.menu_permissions.includes(actionDefinitions.value.find(item=>item.key===key)?.menu||'library'))
}
function roleTemplateActionEnabled(key:ActionKey) { return roleTemplateDraft.value.action_permissions.includes(key) }
function toggleRoleTemplateAction(action:ActionDefinition) {
  if (!roleTemplateMenuEnabled(action.menu)) return
  roleTemplateDraft.value.action_permissions=roleTemplateActionEnabled(action.key)?roleTemplateDraft.value.action_permissions.filter(item=>item!==action.key):[...roleTemplateDraft.value.action_permissions,action.key]
}
function selectAllRoleTemplatePermissions() {
  roleTemplateDraft.value.menu_permissions=menuDefinitions.value.map(item=>item.key)
  roleTemplateDraft.value.action_permissions=actionDefinitions.value.map(item=>item.key)
}
function clearAllRoleTemplatePermissions() {
  roleTemplateDraft.value.menu_permissions=[]
  roleTemplateDraft.value.action_permissions=[]
}
function permissionMenuName(key:string) { return menuDefinitions.value.find(item=>item.key===key)?.name || key }
function permissionActionName(key:string) { return actionDefinitions.value.find(item=>item.key===key)?.name || key }
function closePermissionImpact() {
  if (permissionImpactBusy.value) return
  permissionImpactOpen.value=false
  permissionImpact.value=null
  pendingPermissionImpactAction=null
}
async function confirmPermissionImpact() {
  if (!pendingPermissionImpactAction) return
  permissionImpactBusy.value=true
  try {
    await pendingPermissionImpactAction()
    permissionImpactOpen.value=false
    permissionImpact.value=null
    pendingPermissionImpactAction=null
  } catch (error) { notifyError(error instanceof Error?error.message:'角色保存失败') }
  finally { permissionImpactBusy.value=false }
}
async function saveRoleTemplate() {
  if (!roleTemplateDraft.value.menu_permissions.length) { notifyError('请至少选择一个菜单'); return }
  if (roleTemplateDraft.value.name.trim().length<2) { notifyError('请填写角色名称'); return }
  try {
    const body={...roleTemplateDraft.value,name:roleTemplateDraft.value.name.trim(),description:roleTemplateDraft.value.description.trim()}
    const persist=async()=>{
      if (editingFixedRoleKey.value) await api.updateRoleDefinition(editingFixedRoleKey.value,body)
      else if (editingRoleTemplateId.value) await api.updateRoleTemplate(editingRoleTemplateId.value,body)
      else await api.createRoleTemplate(body)
      roleEditorOpen.value=false;notify(editingRoleTemplateId.value||editingFixedRoleKey.value?'角色已更新':'角色已创建');await loadRoles()
    }
    const roleRef=editingFixedRoleKey.value?`fixed:${editingFixedRoleKey.value}`:editingRoleTemplateId.value
    if (roleRef) {
      const impact=await api.previewRoleImpact(roleRef,body)
      const changed=impact.menus_added.length+impact.menus_removed.length+impact.actions_added.length+impact.actions_removed.length
      if (changed&&impact.affected_count) {
        permissionImpact.value=impact
        pendingPermissionImpactAction=persist
        permissionImpactOpen.value=true
        return
      }
    }
    await persist()
  } catch (error) { notifyError(error instanceof Error?error.message:'角色保存失败') }
}
function removeRoleTemplate(template:any) {
  askConfirmation(`确定删除角色“${template.name}”吗？`,async()=>{
    try {
      if (template.id) await api.deleteRoleTemplate(String(template.id)); else await api.deleteRoleDefinition(String(template.key))
      notify('角色已删除');await loadRoles()
    } catch(error) { notifyError(error instanceof Error?error.message:'角色删除失败') }
  })
}


async function checkServiceHealth() {
  const wasUnavailable=serviceStatus.value.state!=='online'
  try {
    const result=await api.health()
    serviceStatus.value={
      state:result.status==='ok'?'online':'degraded',
      message:result.status==='ok'?'服务连接正常':'部分基础服务暂时不可用',
      checks:result.checks||{},
    }
    if (wasUnavailable && result.status==='ok' && !uploadBusy.value) void loadCurrentPage()
  } catch { serviceStatus.value={state:'offline',message:'无法连接至 API 服务'} }
}


async function createUser() {
  if (newUser.value.username.trim().length < 3) { notifyError('用户名至少需要 3 个字符'); return }
  if (!/^[a-zA-Z0-9_.-]{3,50}$/.test(newUser.value.username.trim())) { notifyError('用户名只能使用 3–50 位英文字母、数字、下划线、点或连字符'); return }
  if (!editingUserId.value && newUser.value.password.length < 8) { notifyError('初始密码至少需要 8 个字符'); return }
  if (editingUserId.value && newUser.value.password && newUser.value.password.length < 8) { notifyError('新密码至少需要 8 个字符'); return }
  const selectedTemplateId=newUser.value.role.startsWith('template:')?newUser.value.role.slice(9):null
  const effectiveRole=selectedTemplateId?'custom':newUser.value.role
  if (effectiveRole === 'custom' && !newUser.value.menu_permissions.length) { notifyError('自定义角色请至少选择一个菜单权限'); return }
  try {
    const body = {username:newUser.value.username.trim(),roles:[effectiveRole],role_template_id:selectedTemplateId,menu_permissions:effectiveRole==='custom'?newUser.value.menu_permissions:roleMenuPermissions.value[effectiveRole],action_permissions:effectiveRole==='custom'?newUser.value.action_permissions:roleActionPermissions.value[effectiveRole],status:newUser.value.status,...(newUser.value.password?{password:newUser.value.password}:{})}
    if (editingUserId.value) await api.updateUser(editingUserId.value,body)
    else await api.createUser(body)
    const message = editingUserId.value ? '用户已更新' : '用户已创建'
    userOpen.value=false; editingUserId.value=null; newUser.value={username:'',password:'',role:'viewer',status:'active',menu_permissions:[],action_permissions:[]}; notify(message); await loadAdmin()
  } catch (error) { notifyError(error instanceof Error ? error.message : '保存用户失败') }
}

function openNewUser() { editingUserId.value=null; newUser.value={username:'',password:'',role:'viewer',status:'active',menu_permissions:[],action_permissions:[]}; userOpen.value=true }
function onUserRoleChange() {
  if (newUser.value.role.startsWith('template:')) {
    const template=permissionTemplates.value.find(item=>String(item.id)===newUser.value.role.slice(9))
    newUser.value.menu_permissions=[...(template?.menu_permissions||[])];newUser.value.action_permissions=[...(template?.action_permissions||[])]
  } else if (newUser.value.role!=='custom') {
    newUser.value.menu_permissions=[...(roleMenuPermissions.value[newUser.value.role]||[])];newUser.value.action_permissions=[...(roleActionPermissions.value[newUser.value.role]||[])]
  }
}
function openNewUserFromTemplate(template:any) { editingUserId.value=null;newUser.value={username:'',password:'',role:template.id?`template:${template.id}`:'custom',status:'active',menu_permissions:[...template.menu_permissions],action_permissions:[...template.action_permissions]};permissionTemplateOpen.value=false;userOpen.value=true }
function openEditUser(user:any) {
  if(user.username==='admin') return
  const actions = [...(user.action_permissions||[])]
  const migratedActions = actions.includes('dataset_manage')
    ? [...actions.filter((key:string)=>key!=='dataset_manage'), 'dataset_create_edit', 'dataset_members_manage', 'dataset_version_publish', 'dataset_version_restore', 'dataset_delete', 'dataset_model_manage']
    : actions
  editingUserId.value=String(user.id)
  newUser.value={username:user.username,password:'',role:user.role_template_id?`template:${user.role_template_id}`:user.roles[0]||'viewer',status:user.status||'active',menu_permissions:[...(user.menu_permissions||[])],action_permissions:[...new Set(migratedActions)] as ActionKey[]}
  userOpen.value=true
}
function userMenuEnabled(menu:Page) { return (newUser.value.role==='custom'||newUser.value.role.startsWith('template:')?newUser.value.menu_permissions:(roleMenuPermissions.value[newUser.value.role]||[])).includes(menu) }
function toggleUserMenu(menu:Page) {
  if (newUser.value.role !== 'custom') return
  const enabled=userMenuEnabled(menu)
  newUser.value.menu_permissions = enabled
    ? newUser.value.menu_permissions.filter((item:Page)=>item!==menu)
    : [...newUser.value.menu_permissions,menu]
  if (!enabled) {
    const menuActions=actionDefinitions.value.filter(action=>action.menu===menu).map(action=>action.key)
    newUser.value.action_permissions=[...new Set([...newUser.value.action_permissions,...menuActions])]
  }
  newUser.value.action_permissions = newUser.value.action_permissions.filter(key => newUser.value.menu_permissions.includes(actionDefinitions.value.find(item=>item.key===key)?.menu || 'library'))
}
function userActionEnabled(action:ActionKey) { return (newUser.value.role==='custom'||newUser.value.role.startsWith('template:')?newUser.value.action_permissions:(roleActionPermissions.value[newUser.value.role]||[])).includes(action) }
function toggleUserAction(action:ActionDefinition) {
  if (newUser.value.role !== 'custom' || !userMenuEnabled(action.menu)) return
  newUser.value.action_permissions = userActionEnabled(action.key) ? newUser.value.action_permissions.filter(item=>item!==action.key) : [...newUser.value.action_permissions,action.key]
}
function selectAllUserMenus() {
  if (newUser.value.role !== 'custom') return
  newUser.value.menu_permissions = menuDefinitions.value.map(item=>item.key)
}
function clearAllUserMenus() {
  if (newUser.value.role !== 'custom') return
  newUser.value.menu_permissions = []
  newUser.value.action_permissions = []
}
function selectAllUserActions() {
  if (newUser.value.role !== 'custom') return
  const enabledMenus = new Set(newUser.value.menu_permissions)
  newUser.value.action_permissions = actionDefinitions.value.filter(item=>enabledMenus.has(item.menu)).map(item=>item.key)
}
function clearAllUserActions() {
  if (newUser.value.role !== 'custom') return
  newUser.value.action_permissions = []
}
function selectAllUserPermissions() {
  if (newUser.value.role !== 'custom') return
  newUser.value.menu_permissions=menuDefinitions.value.map(item=>item.key)
  newUser.value.action_permissions=actionDefinitions.value.map(item=>item.key)
}
function clearAllUserPermissions() {
  if (newUser.value.role !== 'custom') return
  newUser.value.menu_permissions=[]
  newUser.value.action_permissions=[]
}
function removeUser(user:any) { if(user.username==='admin') return; askConfirmation(`确定要删除用户“${user.username}”吗？`,async()=>{await api.deleteUser(String(user.id));notify('用户已删除');await loadAdmin()}) }

async function loadFormats() {
  try {
    const order = manageableFormatTypes
    formatRows.value=(await api.formats()).items.sort((a:any,b:any)=>order.indexOf(a.asset_type)-order.indexOf(b.asset_type))
    formatsLoaded.value = true
  }
  catch (error) { notifyError(error instanceof Error ? error.message : '格式配置加载失败') }
}
function openNewFormat() { if(!availableFormatTypes.value.length)return;editingFormatType.value='';newFormatType.value=availableFormatTypes.value[0];formatRemark.value='';formatValueRows.value=[];formatOpen.value=true }
function openEditFormat(row:any) { const protectedValues=new Set(row.protected_extensions||[]);editingFormatType.value=row.asset_type;formatRemark.value=row.remark||'';formatValueRows.value=(row.extensions||[]).map((value:string)=>({id:nextFormatValueId++,value,editing:false,protected:protectedValues.has(value)}));formatOpen.value=true }
function addFormatValue() { formatValueRows.value.push({id:nextFormatValueId++,value:'',editing:true,protected:false}) }
function removeFormatValue(id:number) { formatValueRows.value=formatValueRows.value.filter(row=>row.id!==id) }
function toggleFormatValueEdit(row:{editing:boolean}) { row.editing=!row.editing }
async function saveFormat() { try { const body={remark:formatRemark.value.trim(),extensions:formatValueRows.value.map(row=>row.value.trim()).filter(Boolean)};if(editingFormatType.value)await api.updateFormat(editingFormatType.value,body);else await api.createFormat({...body,asset_type:newFormatType.value});formatOpen.value=false;notify('格式配置已保存');await loadFormats() } catch(error){notifyError(error instanceof Error?error.message:'保存格式失败')} }
function removeFormat(row:any) { askConfirmation(`确定要删除“${assetTypeLabels[row.asset_type]}”格式类别吗？`,async()=>{await api.deleteFormat(row.asset_type);notify('格式类别已删除');await loadFormats()}) }

async function applyBatchTag() {
  if (batchTagBusy.value) return
  const creating=batchTagAction.value==='add' && batchTagNewMode.value
  const value=(creating ? batchTagNewValue.value : batchTagSelectedValue.value).trim()
  if (!value) { notifyError(creating?'请输入新标签值':'请选择标签值'); return }
  if (creating && batchTagValueDuplicate.value) { notifyError('标签值已存在，请选择已有标签值'); return }
  if (creating && value.length > 100) { notifyError('标签值不能超过100字'); return }
  batchTagBusy.value=true
  try {
    tagRows.value=(await api.tags()).items
    const definition=selectedTagDefinition(batchTagKey.value)
    if (!definition) { notifyError('标签字段已变化，请重新选择'); return }
    if (creating) {
      if (!can('tag_manage')) { notifyError('当前账号无新增标签值权限'); return }
      if (definition.values.some((item:string)=>item.trim().toLocaleLowerCase()===value.toLocaleLowerCase())) { notifyError('标签值已存在，请选择已有标签值'); return }
      await api.addTagValue(batchTagKey.value,value)
      tagRows.value=(await api.tags()).items
    } else if (!definition.values.includes(value)) {
      batchTagValue.value=''
      notifyError('标签值已变化，请重新选择')
      return
    }
    if (batchTagTarget.value === 'upload') {
      const current=uploadTags.value[batchTagKey.value] || []
      if (!current.includes(value)) uploadTags.value={...uploadTags.value,[batchTagKey.value]:[...current,value]}
      batchTagOpen.value=false
      return
    }
    if (batchTagTarget.value === 'detail') {
      await api.batchTags({asset_ids:[String(activeAsset.value.id)],set_tags:{[batchTagKey.value]:value},remove_tags:[],remove_tag_values:{}})
      batchTagOpen.value=false
      const current=activeAsset.value
      await loadAssets()
      if (current) await openAsset(current)
      notify('标签已添加')
      return
    }
    const body = batchTagAction.value === 'add'
      ? {...selectedPayload(),set_tags:{[batchTagKey.value]:value},remove_tags:[],remove_tag_values:{}}
      : {...selectedPayload(),set_tags:{},remove_tags:[],remove_tag_values:{[batchTagKey.value]:[value]}}
    const result = await api.batchTags(body)
    showBatchResult(`批量${batchTagAction.value === 'add' ? '添加' : '删除'}标签结果`, result)
    notify(`已${batchTagAction.value === 'add' ? '添加' : '删除'} ${result.succeeded_count ?? result.succeeded.length} 项素材的标签`)
    batchTagOpen.value = false
    await loadAssets()
  } catch (error) { notifyError(error instanceof Error ? error.message : '批量标签失败') }
  finally { batchTagBusy.value=false }
}

function showBatchResult(title:string, result:any) {
  batchResultTitle.value = title
  batchResult.value = {
    succeeded_count: result.succeeded_count ?? result.succeeded?.length ?? 0,
    failed_count: result.failed_count ?? result.failed?.length ?? 0,
    details: result.details || [],
    details_truncated: Boolean(result.details_truncated),
  }
  batchResultOpen.value = true
}

function changeBatchTagKey() { batchTagValue.value='';batchTagNewMode.value=false;batchTagNewValue.value='' }
function changeBatchTagValue(value:string) { batchTagNewMode.value=value==='action:create';batchTagNewValue.value='' }
async function openBatchTag(target:'library'|'upload'|'detail', action:'add'|'remove'='add') {
  if (batchTagLoading.value) return
  batchTagLoading.value=true
  try {
    tagRows.value=(await api.tags()).items
    if (!tagDefinitions.value.length) { notifyError('暂无可用标签，请先在标签管理中配置'); return }
    batchTagTarget.value=target
    batchTagAction.value=action
    batchTagKey.value=tagDefinitions.value[0].key
    batchTagValue.value=''
    batchTagNewMode.value=false
    batchTagNewValue.value=''
    batchTagOpen.value=true
  } catch (error) { notifyError(error instanceof Error ? error.message : '标签加载失败') }
  finally { batchTagLoading.value=false }
}

function removeUploadTag(key:string, value:string) {
  const next={...uploadTags.value}
  const remaining=(next[key] || []).filter(item=>item!==value)
  if (remaining.length) next[key]=remaining
  else delete next[key]
  uploadTags.value=next
}

async function revokeActiveRelation() {
  if (!activeRelation.value) return
  const relation = {...activeRelation.value}
  try {
    const preview=await api.previewRevokeRelation(String(relation.id))
    const affected=(preview.dataset_effects||[]).map((effect:any)=>`${effect.dataset_name}移出 ${effect.removed.length} 项标注`).join('；')
    askConfirmation(`确定撤销关联吗？${affected ? `当前数据集将同步调整：${affected}。` : ''}`,async()=>{
      await api.revokeRelation(String(relation.id), revokeReason.value.trim())
      notify('关联关系已撤销')
      await loadRelations()
      if(page.value==='lineage'&&lineageRoot.value) await openLineage(lineageRoot.value)
      await openRelationDetail(relation)
    })
  } catch (error) { notifyError(error instanceof Error ? error.message : '撤销失败') }
}

</script>

<template>
  <div class="prototype variant-a" :class="[`skin-${skin}`, `density-${density}`]" @scroll.capture="showTransientScrollbar">
    <header class="topbar">
      <div class="brand"><img class="brand-mark" :src="brandLogoUrl" alt="" width="31" height="31" /><span>视觉资产库</span></div>
      <GlobalSearch :job-state-text="jobStateText" @open="openGlobalResult" @error="notifyError" />
      <div class="header-actions">
        <label class="skin-picker"><span>界面</span><select v-model="skin"><option value="light">白天模式</option><option value="command">夜间模式</option></select></label>
        <button class="icon-button" aria-label="通知">◌</button>
        <button class="profile" title="查看我的权限" @click="syncMyPermissions(true)"><span>{{ String(currentUser?.username || '管').slice(0,1) }}</span><b>{{ currentUser?.username || '未登录' }}</b><small>{{roleText(currentUser?.roles?.[0] || 'admin')}}</small></button>
        <button v-if="currentUser" class="logout-button" @click="logout">退出</button>
      </div>
    </header>

    <section v-if="serviceStatus.state!=='online'" class="service-alert" :class="serviceStatus.state" role="status">
      <div><b>{{serviceStatus.state==='offline'?'系统服务无法连接':'部分服务暂时不可用'}}</b><span>{{serviceStatus.message}}</span><small v-if="serviceStatus.checks">MongoDB {{serviceStatus.checks.mongodb?'正常':'异常'}} · MinIO {{serviceStatus.checks.minio?'正常':'异常'}} · Redis {{serviceStatus.checks.redis?'正常':'异常'}}</small></div>
      <button class="secondary" @click="checkServiceHealth">重新检查</button>
    </section>

    <aside class="sidebar">
      <nav>
        <div v-if="canViewMenu('overview') || canViewMenu('project_overview')" class="nav-label">概览</div>
        <button v-if="canViewMenu('overview')" :class="{ active: page === 'overview' }" @click="setPage('overview')"><span>◈</span>系统概览</button>
        <button v-if="canViewMenu('project_overview')" :class="{ active: page === 'project_overview' }" @click="setPage('project_overview')"><span>▦</span>项目概览</button>
        <div v-if="hasAssetMenuPermission" class="nav-label">资产管理</div>
        <button v-if="canViewMenu('library')" :class="{ active: page === 'library' }" @click="setPage('library')"><span>▦</span>素材库<em>{{assetTotal}}</em></button>
        <button v-if="canViewMenu('datasets')" :class="{ active: page === 'datasets' }" @click="setPage('datasets')"><span>▤</span>数据集</button>
        <button v-if="canViewMenu('relations')" :class="{ active: page === 'relations' }" @click="setPage('relations')"><span>⌁</span>关联关系</button>
        <button v-if="canViewMenu('lineage')" :class="{ active: page === 'lineage' }" @click="setPage('lineage')"><span>⑂</span>模型溯源</button>
        <button v-if="canViewMenu('downloads')" :class="{ active: page === 'downloads' }" @click="setPage('downloads')"><span>⇩</span>任务中心<em>{{jobAllTotal}}</em></button>
        <button v-if="canViewMenu('trash')" :class="{ active: page === 'trash' }" @click="setPage('trash')"><span>♲</span>回收站<em>{{trashTotal || ''}}</em></button>
        <div v-if="hasSystemMenuPermission" class="nav-label">系统管理</div>
        <button v-if="canViewMenu('tags')" :class="{ active: page === 'tags' }" @click="setPage('tags')"><span>◇</span>标签管理</button>
        <button v-if="canViewMenu('formats')" :class="{ active: page === 'formats' }" @click="setPage('formats')"><span>◫</span>格式管理</button>
        <button v-if="canViewMenu('parameters')" :class="{ active: page === 'parameters' }" @click="setPage('parameters')"><span>▣</span>参数管理</button>
        <button v-if="canViewMenu('admin')" :class="{ active: page === 'admin' }" @click="setPage('admin')"><span>⚙</span>用户管理</button>
        <button v-if="canViewMenu('roles')" :class="{ active: page === 'roles' }" @click="setPage('roles')"><span>♙</span>角色管理</button>
        <button v-if="canViewMenu('logs')" :class="{ active: page === 'logs' }" @click="setPage('logs')"><span>≡</span>系统日志</button>
      </nav>
      <div v-if="canViewMenu('library') && hasStorageStats" class="storage">
        <div><span>存储空间</span><b>剩余 {{storageFreePercent}}%</b></div>
        <div class="meter"><i :style="{width:`${storageUsedPercent}%`}"></i></div>
        <small>{{formatStorageSize(storageStats.free)}} 可用 / 共 {{formatStorageSize(storageStats.total)}}</small>
      </div>
    </aside>

    <main>
      <template v-if="page === 'overview'">
        <OverviewView :user-id="currentUser?.id || null" :can-view-menu="canViewMenu" :asset-type-labels="assetTypeLabels" :audit-object-labels="auditObjectLabels" :audit-action-text="auditActionText" :format-storage-size="formatStorageSize" @navigate="setPage" @error="notifyError" />
      </template>

      <template v-else-if="page === 'project_overview'">
        <ProjectOverviewView :can-view-menu="canViewMenu" @dataset="openAssociatedDataset" @asset="openProjectAsset" @error="notifyError" />
      </template>

      <template v-else-if="page === 'library'">
        <section class="page-head">
          <div><h1>素材库</h1></div>
          <div class="primary-actions"><button v-if="selectedCount" class="secondary" @click="clearSelection">× 取消选择</button><div class="selection-pair" role="group" aria-label="选择素材范围"><button class="secondary" :disabled="!filtered.length || allCurrentSelected" @click="selectCurrentPage">✓ 当页</button><button class="secondary" :disabled="!assetFilteredTotal || (Boolean(selectedSetId) && selectedCount===selectedSetTotal)" @click="selectAllFilteredAssets">全部</button></div><button class="secondary" :disabled="!filtered.length" @click="invertCurrentPageSelection">⇄ 反选</button><button class="secondary" @click="resetLibraryPage">↻ 重置页面</button><button v-if="can('saved_view_manage')" class="secondary" @click="openSaveView">☆ 保存视图</button><button v-if="can('asset_upload')" class="primary" @click="openUpload">＋ 上传素材</button></div>
        </section>

        <div class="library-shell">
          <aside class="filters">
            <div class="filter-title"><b>筛选器</b><button @click="resetFilters">重置</button></div>
            <label>资产类型</label>
            <div class="check-list"><button v-for="item in [{key:'image',label:'图片'},{key:'video',label:'视频'},{key:'annotation',label:'标注'},{key:'model',label:'模型'},{key:'archive',label:'压缩文件'},{key:'other',label:'其他'}]" :key="item.key" :class="{active:selectedAssetTypes.includes(item.key)}" @click="toggleAssetType(item.key)"><i>{{selectedAssetTypes.includes(item.key)?'✓':'○'}}</i><span>{{item.label}}</span><b>{{assetTypeCounts[item.key] || 0}}</b></button></div>
            <button class="untagged-filter" :class="{active:noTags}" @click="noTags=!noTags;applyAssetFilters()"><span>◇</span><b>无标签</b><em>{{untaggedTotal}}</em><i>{{ noTags ? '✓' : '' }}</i></button>
            <div class="advanced-head"><div><b>高级筛选条件</b><small>多个条件可组合</small></div><button @click="addFilterRule">＋ 条件</button></div>
            <div class="match-mode"><span>符合</span><button :class="{active:matchMode==='all'}" @click="matchMode='all'">全部条件</button><button :class="{active:matchMode==='any'}" @click="matchMode='any'">任一条件</button></div>
            <div class="filter-rules">
              <div v-for="(rule,index) in filterRules" :key="rule.id" class="filter-rule">
                <div class="rule-number">{{ index === 0 ? '当' : matchMode === 'all' ? '且' : '或' }}</div>
                <TagOptionSelect v-model="rule.tag" label="标签名称" :options="filterFieldOptions" searchable @change="changeRuleTag(rule)" />
                <select v-model="rule.operator" aria-label="筛选条件" @change="changeRuleOperator(rule)"><template v-if="isTimeFilter(rule.tag)"><option value="equals">等于</option><option value="lt">小于</option><option value="gt">大于</option><option value="between">位于</option></template><template v-else><option value="contains">包含</option><option value="notContains">不包含</option></template></select>
                <div v-if="isTimeFilter(rule.tag)" class="filter-time-values" :class="{range:rule.operator==='between'}"><input v-model="rule.value" type="datetime-local" step="1" aria-label="开始时间" @change="rule.operator==='between' && rule.valueEnd && new Date(rule.valueEnd).getTime() <= new Date(rule.value).getTime() ? rule.valueEnd=nextDateTimeValue(rule.value) : null" /><span v-if="rule.operator==='between'">至</span><input v-if="rule.operator==='between'" v-model="rule.valueEnd" type="datetime-local" step="1" :min="nextDateTimeValue(rule.value)" aria-label="结束时间" /></div>
                <TagOptionSelect v-else-if="selectedFilterDefinition(rule.tag)?.values?.length && !useManualFilterInput(rule)" v-model="rule.value" class="filter-value-select" label="标签值" :options="filterValueOptions(rule)" placeholder="请选择" searchable @change="changeFilterValueChoice(rule,$event)" />
                <div v-else-if="useManualFilterInput(rule)" class="filter-value-manual"><input v-model="rule.value" placeholder="请输入值" aria-label="标签值" /><button type="button" @click="returnToFilterValues(rule)">选标签值</button></div>
                <input v-else v-model="rule.value" placeholder="请输入值" aria-label="标签值" />
                <button class="remove-rule" aria-label="移除条件" @click="removeFilterRule(rule.id)">×</button>
              </div>
              <datalist id="tag-values"><template v-for="tag in tagDefinitions" :key="tag.key"><option v-for="value in tag.values" :key="`${tag.key}-${value}`" :value="value" /></template></datalist>
            </div>
            <button class="apply-filter" @click="applyAdvancedFilters">应用筛选</button>
            <div class="saved"><b>已保存视图</b><div v-for="view in savedViewRows" :key="view.id" class="saved-row"><button class="saved-name" @click="applySavedView(view)">{{view.name}} <small>{{(view.shared_scope==='team'||view.shared)?'团队共享':'仅自己'}}</small></button><button v-if="can('saved_view_manage')&&String(view.owner_id)===String(currentUser?.id)" class="saved-icon" title="修改名称和共享范围" aria-label="修改保存视图" @click="openRenameView(view)">✎</button><button v-if="can('saved_view_manage')&&String(view.owner_id)===String(currentUser?.id)" class="saved-icon delete" title="删除" aria-label="删除保存视图" @click="removeSavedView(String(view.id),view.name)">×</button></div><small v-if="!savedViewRows.length">暂无保存视图</small></div>
          </aside>

          <section class="content-panel">
            <div class="toolbar">
              <div>当前页 <b>{{ filtered.length }}</b> 项 <span>· 全部 {{assetFilteredTotal}} 项</span></div>
              <div><button :class="{active:libraryView==='cards'}" @click="libraryView='cards'">卡片</button><button :class="{active:libraryView==='table'}" @click="libraryView='table'">表格</button><button v-if="libraryView==='table'" @click="columnSettingsOpen=true">列设置</button><button v-if="libraryView==='cards'" :class="{ active: density === 'compact' }" @click="density='compact'">紧凑</button><button v-if="libraryView==='cards'" :class="{ active: density === 'comfortable' }" @click="density='comfortable'">舒适</button><select v-model="assetSort" @change="applyAssetFilters"><option value="created_at">最近更新</option><option value="name">名称</option><option value="size">文件大小</option></select><button @click="assetDirection=assetDirection==='desc'?'asc':'desc';applyAssetFilters()">{{assetDirection==='desc'?'降序':'升序'}}</button></div>
            </div>

            <div v-if="selectedCount" class="batch-bar"><b>已选 {{ selectedCount }} 项</b><button v-if="can('asset_delete')" class="batch-delete" @click="deleteSelectedAssets">删除</button><button v-if="can('asset_edit')" @click="openBatchTag('library','remove')">删除标签</button><button v-if="can('asset_edit')" @click="openBatchTag('library','add')">添加标签</button><button v-if="can('dataset_create_edit')" @click="collectionOpen=true">创建数据集</button><button v-if="can('relation_manage')&&!selectedSetId" @click="setPage('relations')">建立关系</button><button v-if="can('export_create')" :disabled="exportBusy" @click="exportSelected">导出</button></div>

            <div v-if="demoState === 'loading'" class="state-panel"><div class="spinner"></div><b>正在加载素材</b><p>正在获取筛选结果和预览信息…</p></div>
            <div v-else-if="demoState === 'error'" class="state-panel error-state"><span>!</span><b>素材加载失败</b><p>服务暂时不可用，请检查连接后重试。</p><button @click="loadAssets">重新加载</button></div>
            <div v-else-if="demoState === 'forbidden'" class="state-panel"><span>⌾</span><b>没有查看权限</b><p>当前角色不能访问该项目，请联系管理员授权。</p><button @click="setPage('admin')">查看我的角色</button></div>
            <div v-else-if="filtered.length && demoState !== 'empty' && libraryView==='cards'" class="asset-grid">
              <article v-for="asset in filtered" :key="asset.id" class="asset-card" :class="{ selected: isAssetSelected(asset.id) }">
                <button class="asset-preview" :style="{ background: asset.tone }" @click="openAsset(asset)">
                  <img v-if="canDisplayMediaPreview(asset)" :src="asset.preview_url!" :alt="asset.name" loading="lazy" decoding="async" />
                  <span v-if="asset.type==='视频' && canDisplayMediaPreview(asset)" class="play-badge">▶</span>
                  <span v-if="!canDisplayMediaPreview(asset)" class="visual-code">{{ asset.type === '图片' ? 'IMG' : asset.type === '视频' ? 'VIDEO' : asset.type === '模型' ? 'MODEL' : 'DATA' }}</span>
                  <small>{{ asset.mark }}</small>
                </button>
                <button class="selector" :aria-label="`选择 ${asset.name}`" @click="toggleSelect(asset.id)">{{ isAssetSelected(asset.id) ? '✓' : '' }}</button>
                <div class="asset-info"><b :title="asset.name">{{ asset.name }}</b><span v-if="assetTagEntries(asset).length"><i v-for="tag in assetTagEntries(asset).slice(0,2)" :key="`${tag.key}-${tag.value}`" class="asset-tag" :style="{'--tag-color':tag.color}" :title="`${tag.label}：${tag.value}`">{{tag.value}}</i></span><small>{{ asset.type }} · {{asset.createdAt}} <em v-if="asset.status==='processing'||asset.status==='queued'" class="processing-state">处理中</em><em v-else-if="asset.status==='failed'" class="failed-state">处理失败</em></small></div>
              </article>
            </div>
            <div v-else-if="filtered.length && demoState !== 'empty'" class="asset-custom-table" :style="{'--asset-columns':assetColumns.length}"><div class="asset-custom-row head"><span v-for="column in assetColumnDefinitions.filter(item=>assetColumns.includes(item.key))" :key="column.key">{{column.label}}</span><span>操作</span></div><button v-for="asset in filtered" :key="asset.id" class="asset-custom-row" @click="openAsset(asset)"><span v-for="column in assetColumnDefinitions.filter(item=>assetColumns.includes(item.key))" :key="column.key" :title="assetColumnValue(asset,column.key)"><b v-if="column.key==='name'">{{asset.name}}</b><span v-else-if="column.key==='tags'" class="asset-table-tags"><i v-for="tag in assetTagEntries(asset).slice(0,2)" :key="`${tag.key}-${tag.value}`" class="asset-tag" :style="{'--tag-color':tag.color}" :title="`${tag.label}：${tag.value}`">{{tag.value}}</i><template v-if="!assetTagEntries(asset).length">—</template></span><template v-else>{{assetColumnValue(asset,column.key)}}</template></span><span>详情 ›</span></button></div>
            <div v-else class="empty"><b>没有匹配的素材</b><p>调整筛选条件或清空搜索词后重试。</p><button @click="query='';resetFilters()">清空筛选</button></div>
            <div v-if="assetFilteredTotal" class="pagination"><span>{{assetPageSize===0?`已加载 ${assets.length} / ${assetFilteredTotal} 项`:`第 ${assetPage} / ${assetPages} 页`}}</span><button v-if="assetPageSize===0&&assetAllCursor" :disabled="assetAllLoading" @click="loadMoreAssets">{{assetAllLoading?'加载中…':'继续加载'}}</button><label>每页 <select v-model="assetPageSize" @change="clearSelection();assetPage=1;loadAssets()"><option :value="20">20</option><option :value="50">50</option><option :value="100">100</option><option :value="200">200</option><option :value="0">全部</option></select> 项</label><button v-if="assetPageSize!==0" :disabled="assetPage===1" @click="changeAssetPage(assetPage-1)">‹</button><button v-if="assetPageSize!==0" :disabled="assetPage===assetPages" @click="changeAssetPage(assetPage+1)">›</button></div>
          </section>
        </div>
      </template>

      <template v-else-if="page === 'datasets'">
        <DatasetView :status-values="datasetStatusValues" :project-values="datasetProjectValues" :filter-definitions="filterDefinitions" :open-request="datasetOpenRequest" :list-request-nonce="datasetListRequestNonce" :resume-draft="datasetResumeDraft" :can-create-edit="can('dataset_create_edit')" :can-manage-members="can('dataset_members_manage')" :can-publish-version="can('dataset_version_publish')" :can-restore-version="can('dataset_version_restore')" :can-delete="can('dataset_delete')" :can-manage-models="can('dataset_model_manage')" :can-edit-model-parameters="can('asset_edit')" :can-export="can('export_create')" :can-manage-projects="canViewMenu('tags') && can('tag_manage')" @notify="notify" @export="previewDatasetExport" @add-project="openProjectTag" @resumed="datasetResumeDraft=null" />
      </template>

      <template v-else-if="page === 'relations'">
        <section class="page-head"><div><h1>关联关系</h1></div></section>
        <div v-if="can('relation_manage')" class="relation-workflow-tabs"><button :class="{active:relationWorkflow==='auto'}" @click="relationWorkflow='auto'">图片与标注</button><button :class="{active:relationWorkflow==='model'}" @click="relationWorkflow='model'">数据集与模型</button></div>
        <section v-if="can('relation_manage')&&relationWorkflow==='auto'" class="auto-relation-guide"><div><h2>创建图片与标注关联关系</h2><p>仅检索尚未关联图片的标注，并按文件名或标注内的图片引用匹配。</p></div><button class="primary" :disabled="autoRelationLoading" :aria-busy="autoRelationLoading" @click="previewAutoRelations">{{autoRelationLoading ? '正在匹配…' : '自动关联'}}</button></section>
        <section v-else-if="can('relation_manage')&&relationWorkflow==='model'" class="relation-builder">
          <article><div class="relation-step-head"><div><span>第 1 步</span><h2>选择模型</h2></div><button v-if="selectedModel" type="button" @click="resetRelationModel">重置</button></div><div class="drop-zone"><b>{{selectedModel?.name||'尚未选择模型'}}</b><small v-if="!selectedModel">只展示模型类型素材</small><button @click="openAdvancedRelationPicker('model')">{{selectedModel?'更换模型':'选择模型'}}</button></div></article>
          <div class="relation-arrow"><b>数据集版本</b><span>→</span></div>
          <article><div class="relation-step-head"><div><span>第 2 步</span><h2>选择已发布版本</h2></div><button v-if="relationDatasetId||relationVersionId" type="button" @click="resetRelationDataset">重置</button></div><div class="drop-zone target"><div class="relation-select"><button type="button" class="relation-select-trigger" aria-label="数据集" :aria-expanded="relationSelectOpen==='dataset'" @click="relationSelectOpen=relationSelectOpen==='dataset'?'':'dataset'">{{relationDatasets.find((item:any)=>item.id===relationDatasetId)?.name||'选择数据集'}}<span>⌄</span></button><div v-if="relationSelectOpen==='dataset'" class="relation-select-options" @scroll.passive="loadMoreRelationDatasetsOnScroll"><button v-for="dataset in relationDatasets" :key="dataset.id" type="button" :class="{active:relationDatasetId===dataset.id}" @click="relationDatasetId=dataset.id;relationSelectOpen='';changeRelationDataset()">{{dataset.name}}</button><small v-if="relationDatasetLoading">正在加载更多数据集…</small><small v-else-if="relationDatasets.length<relationDatasetTotal">继续向下滚动加载（{{relationDatasets.length}} / {{relationDatasetTotal}}）</small></div></div><div class="relation-select"><button type="button" class="relation-select-trigger" aria-label="数据集版本" :aria-expanded="relationSelectOpen==='version'" :disabled="!relationDatasetId" @click="relationSelectOpen=relationSelectOpen==='version'?'':'version'">{{relationVersions.find((item:any)=>item.id===relationVersionId)?.version||'选择版本'}}<span>⌄</span></button><div v-if="relationSelectOpen==='version'" class="relation-select-options"><button v-for="version in relationVersions" :key="version.id" type="button" :class="{active:relationVersionId===version.id}" @click="relationVersionId=version.id;relationSelectOpen=''">{{version.version}} · {{version.member_count}} 项素材</button></div></div></div></article>
        </section>
        <section v-if="can('relation_manage')&&relationWorkflow==='model'" class="validation"><span>第 3 步</span><b>关系预览</b><div><span>{{selectedModel?.name||'未选择模型'}} → {{relationVersions.find((item:any)=>item.id===relationVersionId)?.version||'未选择版本'}}</span></div><button class="primary" @click="previewModelRelations">确认关系</button></section>
        <section class="relation-history">
          <div class="section-title"><div><h2>历史关联关系</h2></div><label>每页 <select v-model="relationPageSize" @change="relationPage=1;loadRelations()"><option :value="10">10 条</option><option :value="20">20 条</option><option :value="50">50 条</option></select></label></div>
          <div class="relation-history-filters"><input v-model="relationHistoryQuery" placeholder="搜索素材名称或备注" @input="relationHistoryAssetId=''" @keyup.enter="relationPage=1;loadRelations()" /><select v-model="relationHistoryType"><option value="">全部关系</option><option v-for="(label,key) in historyRelationTypeLabels" :key="key" :value="key">{{label}}</option></select><select v-model="relationHistoryStatus"><option value="">全部状态</option><option value="active">生效中</option><option value="revoked">已撤销</option></select><input v-model="relationHistoryCreator" placeholder="创建人" /><label>开始时间<input v-model="relationHistoryFrom" type="datetime-local" step="1" /></label><label>结束时间<input v-model="relationHistoryTo" type="datetime-local" step="1" :min="relationHistoryFrom" /></label><button @click="resetRelationHistoryFilters">重置</button><button @click="relationPage=1;loadRelations()">筛选</button></div>
          <div v-if="relationHistoryAssetId" class="relation-asset-filter">仅显示当前素材的关联关系 <button type="button" @click="resetRelationHistoryFilters">清除筛选</button></div>
          <div class="relation-table"><div class="relation-row head"><span>源资产</span><span>关系</span><span>目标资产</span><span>创建人</span><span>创建时间</span><span>状态</span><span></span></div><button v-for="item in pagedRelations" :key="item.id" class="relation-row" @click="openRelationDetail(item)"><span><i>{{item.sourceType}}</i><b>{{item.source}}</b></span><strong>{{item.relation}}</strong><span><i>{{item.targetType}}</i><b>{{item.target}}</b></span><span>{{item.operator}}</span><span>{{item.createdAt}}</span><em :class="item.status==='生效中'?'active':'revoked'">{{item.status}}</em><u>详情 ›</u></button></div>
          <div class="pagination"><span>共 {{relationTotal}} 条</span><button :disabled="relationPage===1" @click="relationPage--;loadRelations()">‹</button><template v-for="(num,index) in visibleRelationPages" :key="num"><span v-if="index>0&&num-visibleRelationPages[index-1]>1" class="pagination-ellipsis">…</span><button :class="{active:relationPage===num}" @click="relationPage=num;loadRelations()">{{num}}</button></template><button :disabled="relationPage===relationPages" @click="relationPage++;loadRelations()">›</button></div>
        </section>
      </template>

      <template v-else-if="page === 'lineage'">
        <section class="page-head"><div><h1>模型溯源</h1></div><div class="primary-actions"><button v-if="lineageRoot" class="secondary" @click="resetLineagePage">重置页面</button><button v-if="lineageRoot&&can('relation_manage')" class="secondary" @click="selectedModel=lineageRoot;relationWorkflow='model';setPage('relations')">补充关联</button><button class="primary" @click="openLineagePicker">选择模型</button></div></section>
        <section v-if="lineageLoading" class="state-panel"><div class="spinner"></div><b>正在加载关系图谱</b></section>
        <section v-else-if="lineageRoot" class="lineage-results"><article class="lineage-root"><small>当前模型</small><b>{{lineageRoot.name}}</b><dl><div><dt>备注</dt><dd :title="lineageRoot.remark||''">{{lineageRoot.remark||'暂无备注'}}</dd></div><div><dt>对象大小</dt><dd>{{formatStorageSize(Number(lineageRoot.size||0))}}</dd></div><div><dt>创建时间</dt><dd>{{lineageRoot.created_at?new Date(lineageRoot.created_at).toLocaleString('zh-CN'):'时间未知'}}</dd></div><div><dt>修改时间</dt><dd>{{lineageRoot.updated_at?new Date(lineageRoot.updated_at).toLocaleString('zh-CN'):lineageRoot.created_at?new Date(lineageRoot.created_at).toLocaleString('zh-CN'):'时间未知'}}</dd></div></dl></article><div class="lineage-toolbar"><div><button :class="{active:lineageView==='graph'}" @click="lineageView='graph'">关系图</button><button :class="{active:lineageView==='list'}" @click="lineageView='list'">分组列表</button></div><select v-model="lineageTypeFilter"><option value="">全部类型</option><option value="image">图片文件</option><option value="annotation">标注文件</option><option value="video">视频文件</option><option value="archive">压缩文件</option><option value="other">其他文件</option><option value="dataset_version">数据集</option></select></div><div v-if="lineageView==='graph' && (lineageDatasets.length || lineageAssetGroups.some(group => group.items.length))" class="lineage-flow lineage-flow-compact"><section class="lineage-flow-groups"><template v-for="group in lineageAssetGroups" :key="group.key"><button class="lineage-group-head" @click="toggleLineageGroup(group.key)"><span><i>{{assetTypeLabels[group.key]||group.label}}</i><b>{{group.label}}</b></span><strong>{{group.items.length}} 项 {{lineageExpanded===group.key?'⌃':'⌄'}}</strong></button><div v-if="lineageExpanded===group.key" class="lineage-group-items"><button v-for="item in group.items" :key="item.id" :title="item.name" @click="openLineageItem(item)"><b>{{item.name}}</b><span class="lineage-item-sources"><small v-for="source in item.sources" :key="source.id" :title="`数据集：${source.name} 版本号：${source.version}`">数据集：{{source.name}}　版本号：{{source.version}}</small></span></button></div></template><button v-if="!lineageTypeFilter || lineageTypeFilter==='dataset_version'" class="lineage-group-head" @click="toggleLineageGroup('datasets')"><span><i>数据集</i><b>数据集</b></span><strong>{{lineageDatasets.length}} 个 {{lineageExpanded==='datasets'?'⌃':'⌄'}}</strong></button><div v-if="(!lineageTypeFilter || lineageTypeFilter==='dataset_version') && lineageExpanded==='datasets'" class="lineage-group-items dataset-items"><button v-for="item in lineageDatasets" :key="item.id" :title="item.name" @click="openLineageItem(item)"><span><b>{{item.node.dataset_name||item.name}}</b><em>{{item.node.version||'当前数据集'}}</em></span><small>素材构成：图片 {{item.node.counts?.image||0}}、视频 {{item.node.counts?.video||0}}、标注 {{item.node.counts?.annotation||0}}、压缩文件 {{item.node.counts?.archive||0}}、其他 {{item.node.counts?.other||0}}</small></button><p v-if="!lineageDatasets.length">暂无关联数据集</p></div></section><div class="lineage-flow-arrow"><span>→</span></div><article><i>模型</i><b>{{lineageRoot.name}}</b><small>当前模型</small></article></div><div v-else-if="filteredLineageEdges.length&&lineageView==='list'" class="lineage-groups"><section v-for="group in lineageGroups" :key="String(group[0])"><h3>{{assetTypeLabels[String(group[0])]||String(group[0])}} · {{group[1].length}}</h3><button v-for="edge in group[1]" :key="edge.id" @click="openLineageEdge(edge)"><b>{{edge.relation}}</b><span>{{edge.source}} → {{edge.target}}</span></button></section></div><div v-else class="empty"><b>暂无关联关系</b><p>可以在关联关系中将模型关联到已发布的数据集版本。</p></div><small v-if="lineageView==='graph'">当前展示节点 {{lineageDisplayedNodeCount}} 个，关系 {{lineageDisplayedRelationCount}} 条</small><small v-else>当前显示关系 {{filteredLineageEdges.length}} 条</small></section>
        <section v-else class="empty"><b>尚未选择模型</b><p>选择一个模型资产后查看完整溯源关系。</p><button @click="openLineagePicker">选择模型</button></section>
      </template>

      <template v-else-if="page === 'downloads'">
        <JobsView :jobs="jobs" :can-export="can('export_create')" @navigate="setPage" />
      </template>

      <template v-else-if="page === 'trash'">
        <TrashView :trash="trash" :can-manage="can('trash_manage')" :can-display-media-preview="canDisplayMediaPreview" />
      </template>

      <template v-else-if="page === 'tags'">
        <TagsView :rows="tagRows" :can-manage="can('tag_manage')" @create="openNewTag" @edit="openEditTag" @remove="removeTag" />
      </template>

      <template v-else-if="page === 'formats'">
        <FormatsView :rows="formatRows" :can-manage="can('format_manage')" :loaded="formatsLoaded" :available-types="availableFormatTypes" :type-labels="assetTypeLabels" @create="openNewFormat" @edit="openEditFormat" @remove="removeFormat" />
      </template>

      <template v-else-if="page === 'parameters'">
        <ParametersView :can-manage="can('parameter_manage')" @notify="notify" />
      </template>

      <template v-else-if="page === 'admin'">
        <section class="page-head"><div><h1>用户管理</h1></div><div v-if="can('user_manage')" class="primary-actions"><button class="secondary" @click="permissionTemplateOpen=true">按角色新增</button><button class="primary" @click="openNewUser">＋ 新增用户</button></div></section>
        <section v-if="userRows.length" class="data-table admin-users"><div class="table-row head"><span>用户名</span><span>角色</span><span>状态</span><span>操作</span></div><div v-for="user in userRows" :key="user.id" class="table-row"><b>{{user.username}}</b><span>{{userRoleText(user)}}</span><span>{{userStatusText(user.status)}}</span><span class="user-actions"><template v-if="user.username!=='admin'&&can('user_manage')"><button @click="openEditUser(user)">编辑</button><button class="danger-inline" @click="removeUser(user)">删除</button></template><span v-else>—</span></span></div></section>
      </template>

      <template v-else-if="page === 'roles'">
        <section class="page-head"><div><h1>角色管理</h1></div><button v-if="can('role_manage')" class="primary" @click="openNewRoleTemplate">＋ 新建角色</button></section>
        <section class="data-table role-management-table"><div class="table-row head"><span>角色名称</span><span>角色说明</span><span>菜单权限</span><span>操作权限</span><span>操作</span></div><div v-for="role in [...roleDefinitions,...permissionTemplates.filter(item=>!item.built_in)]" :key="role.id||role.key" class="table-row"><b>{{role.name}}</b><span :title="role.description||''">{{role.description||'—'}}</span><span>{{role.menu_permissions.length}} 项</span><span>{{role.action_permissions.length}} 项</span><span class="role-row-actions"><template v-if="role.key!=='admin'&&can('role_manage')"><button class="secondary compact-action" @click="openEditRoleTemplate(role)">编辑</button><button class="danger-inline compact-action" @click="removeRoleTemplate(role)">删除</button></template><span v-else>—</span></span></div></section>
      </template>

      <template v-else-if="page === 'logs'">
        <AuditLogsView :logs="audit" :presentation="auditPresentation" />
      </template>
    </main>


    <div v-if="activeAsset" class="detail-sheet-stage" :class="{'upload-conflict-stage':uploadOpen&&uploadConflictResult}" @click.self="closeAssetDetail">
    <aside class="detail-sheet" :class="{'is-scrolling':detailSheetScrolling,'upload-conflict-detail':uploadOpen&&uploadConflictResult}" @scroll.passive="showDetailScrollbar">
      <button class="close" @click="closeAssetDetail">×</button>
      <div class="detail-preview annotation-preview" :class="{'media-detail':activeAsset.type==='图片'||activeAsset.type==='视频'}" :style="[{background:activeAsset.tone},detailMediaStyle]"><img v-if="activeAsset.type==='图片' && (activeAsset.download_url||activeAsset.preview_url)" :src="activeAsset.download_url||activeAsset.preview_url" :alt="activeAsset.name" title="点击查看原图" @click="openMediaViewer" /><video v-else-if="activeAsset.type==='视频' && activeAsset.download_url" :src="activeAsset.download_url" :poster="activeAsset.preview_url" preload="metadata" title="点击查看原视频" @click="openMediaViewer">当前浏览器不支持播放此视频</video><svg v-if="activeAsset.type==='图片' && activeAnnotationSource?.items?.length" class="annotation-layer" viewBox="0 0 100 100" preserveAspectRatio="none"><g v-for="item in activeAnnotationSource.items" :key="item.id"><polygon v-for="(polygon,index) in item.polygons || []" :key="`${item.id}-${index}`" :points="polygonPoints(polygon)" :fill="annotationColor(item.label)" fill-opacity=".18" :stroke="annotationColor(item.label)" vector-effect="non-scaling-stroke" /><rect :x="item.bbox.x*100" :y="item.bbox.y*100" :width="item.bbox.width*100" :height="item.bbox.height*100" fill="none" :stroke="annotationColor(item.label)" vector-effect="non-scaling-stroke" /><text v-if="item.label&&item.label!=='未命名类别'" :x="item.bbox.x*100" :y="Math.max(3,item.bbox.y*100)" :fill="annotationColor(item.label)" vector-effect="non-scaling-stroke">{{item.label}}{{item.confidence!=null?` ${(item.confidence*100).toFixed(0)}%`:''}}</text></g></svg><b v-if="activeAsset.type!=='图片'&&activeAsset.type!=='视频'">{{activeAsset.type}}</b><span>{{activeAsset.mark}}</span></div>
      <nav class="detail-navigation" aria-label="素材切换"><button :disabled="!hasPreviousAsset" aria-label="上一项素材" @click="openAdjacentAsset(-1)"><span>‹</span> 上一项</button><button :disabled="!hasNextAsset" aria-label="下一项素材" @click="openAdjacentAsset(1)">下一项 <span>›</span></button></nav>
      <section v-if="activeAsset.type==='图片'" class="annotation-source-panel"><div><b>标注预览</b><small v-if="annotationLoading">正在读取关联标注…</small><small v-else-if="!annotationSources.length">尚未建立图片与标注的对应关系</small><small v-else-if="activeAnnotationSource?.error">{{activeAnnotationSource.error}}</small><small v-else-if="activeAnnotationSource && !activeAnnotationSource.matched">关联标注中未找到当前图片</small><small v-else-if="!activeAnnotationSource?.items?.length">{{activeAnnotationSource?.ignored_shapes ? '已关联标注，暂无支持的形状' : '已关联标注，文件中没有标注形状'}}</small><small v-else>{{activeAnnotationSource?.format}} · {{activeAnnotationSource.items.length}} 个标注<span v-if="activeAnnotationSource?.ignored_shapes"> · 已忽略 {{activeAnnotationSource.ignored_shapes}} 个未支持形状</span></small></div><select v-if="annotationSources.length" v-model="selectedAnnotationSourceId"><option v-for="source in annotationSources" :key="source.annotation_asset_id" :value="source.annotation_asset_id">{{source.annotation_name}} · {{source.format || '待识别'}}</option></select></section>
      <section v-if="activeAsset.datasets?.length" class="annotation-source-panel asset-dataset-panel"><div class="asset-dataset-title"><b>所属数据集</b><small>{{activeAsset.datasets.length}} 个数据集</small></div><div class="asset-dataset-list"><button v-for="dataset in activeAsset.datasets" :key="dataset.id" :title="dataset.name" @click="openAssociatedDataset(dataset.id)"><b>{{dataset.name}}</b><span>{{dataset.versions?.length?dataset.versions.join('、'):'当前数据集'}}</span></button></div></section>
      <h2>{{ activeAsset.name }}</h2>
      <button v-if="can('asset_edit')" type="button" class="detail-add-tag" @click="openBatchTag('detail')">＋ 添加标签</button>
      <div v-if="assetTagEntries(activeAsset).length" class="detail-tags"><span v-for="tag in assetTagEntries(activeAsset)" :key="`${tag.key}-${tag.value}`" class="asset-tag" :style="{'--tag-color':tag.color}" :title="tag.label"><i>{{tag.value}}</i><button v-if="can('asset_edit')" :aria-label="`删除标签 ${tag.label} ${tag.value}`" title="删除标签" @click="removeAssetTag(tag.key,tag.value)">×</button></span></div>
      <section v-if="can('asset_edit')" class="asset-remark"><label>备注<textarea v-model="remarkDraft" rows="3" maxlength="1000" placeholder="请输入素材备注"></textarea></label><button class="secondary" :disabled="remarkSaving" @click="saveAssetRemark">{{remarkSaving?'保存中…':'保存备注'}}</button></section>
      <dl><dt>资产 ID</dt><dd>{{activeAsset.id}}</dd><dt>校验值</dt><dd>{{activeAsset.sha256 || '计算中'}}</dd><dt>对象大小</dt><dd>{{activeAsset.size ? `${(activeAsset.size/1024/1024).toFixed(2)} MB` : '未知'}}</dd><dt>处理状态</dt><dd :class="{failed:activeAsset.status==='failed'}">{{processingStatusText(activeAsset.status)}}</dd><dt>创建时间</dt><dd>{{activeAsset.createdAt}}</dd><dt>修改时间</dt><dd>{{activeAsset.updatedAt || activeAsset.createdAt}}</dd><template v-if="activeAsset.processing_error?.message"><dt>失败原因</dt><dd class="failed">{{activeAsset.processing_error.message}}</dd></template></dl>
      <div class="relation-mini"><b>关联关系</b><p>当前有效关系 <button v-if="activeAsset.relations?.length&&canViewMenu('relations')" type="button" :aria-label="`查看 ${activeAsset.name} 的 ${activeAsset.relations.length} 条关联关系`" @click="openAssetRelations">{{activeAsset.relations.length}}</button><span v-else>{{activeAsset.relations?.length || 0}}</span></p></div>
      <section class="operation-history"><b>操作历史</b><p v-if="!assetHistory.length">暂无操作记录</p><template v-else><ol><li v-for="item in visibleAssetHistory" :key="item.id"><span>{{auditActionText(item.action)}}</span><small>{{item.actor_username || '系统'}} · {{new Date(item.created_at).toLocaleString('zh-CN')}}</small><em v-if="item.action==='asset.overwritten'">{{item.changes?.relations_preserved?'已保留原有关联关系':'已替换原文件'}}</em></li></ol><button v-if="assetHistoryTotal>3" type="button" class="operation-history-toggle" :disabled="assetHistoryLoading" :aria-expanded="assetHistoryExpanded" @click="toggleAssetHistory">{{assetHistoryLoading?'加载中…':assetHistoryExpanded?'收起':'展示全部'}}</button></template></section>
      <div v-if="activeAsset.type==='模型'||activeAsset.download_url" class="detail-actions">
        <button v-if="activeAsset.type==='模型'" class="secondary full" @click="modelParametersAssetId=String(activeAsset.id)">参数配置</button>
        <button v-if="activeAsset.type==='模型'" class="secondary full" @click="openLineage(activeAsset)">查看模型溯源</button>
        <a v-if="activeAsset.download_url" class="primary full button-link" :href="activeAsset.download_url" :download="activeAsset.name">下载原文件</a>
      </div>
    </aside>
    </div>

    <ModelParametersDialog v-if="modelParametersAssetId&&activeAsset" ref="modelParametersDialog" :asset-id="modelParametersAssetId" :asset-name="activeAsset.name" :can-edit="can('asset_edit')" @close="modelParametersAssetId=null" @notify="notify" />

    <div v-if="activeRelation" class="detail-sheet-stage" @click.self="closeRelationDetail">
    <aside class="detail-sheet relation-detail" :class="{'is-scrolling':detailSheetScrolling}" @scroll.passive="showDetailScrollbar">
      <button class="close" @click="closeRelationDetail">×</button>
      <nav class="detail-navigation relation-navigation" aria-label="关联关系切换"><button :disabled="!hasPreviousRelation" aria-label="上一项关联关系" @click="openAdjacentRelation(-1)"><span>‹</span> 上一项</button><button :disabled="!hasNextRelation" aria-label="下一项关联关系" @click="openAdjacentRelation(1)">下一项 <span>›</span></button></nav>
      <h2>{{activeRelation.relation}}</h2>
      <div class="relation-route"><div><button v-if="activeRelation.sourceAsset&&['image','video'].includes(activeRelation.sourceAsset.type)" class="relation-media-thumb" @click="openRelationMedia(activeRelation.sourceAsset)"><img v-if="activeRelation.sourceAsset.preview_url" :src="activeRelation.sourceAsset.preview_url" :alt="activeRelation.source" /><span v-else>{{activeRelation.sourceType}}</span></button><small>源资产 · {{activeRelation.sourceType}}</small><b :title="activeRelation.source">{{activeRelation.source}}</b></div><span>→</span><div><button v-if="activeRelation.targetAsset&&['image','video'].includes(activeRelation.targetAsset.type)" class="relation-media-thumb" @click="openRelationMedia(activeRelation.targetAsset)"><img v-if="activeRelation.targetAsset.preview_url" :src="activeRelation.targetAsset.preview_url" :alt="activeRelation.target" /><span v-else>{{activeRelation.targetType}}</span></button><small>目标资产 · {{activeRelation.targetType}}</small><b :title="activeRelation.target">{{activeRelation.target}}</b></div></div>
      <dl><dt>当前状态</dt><dd><span :class="activeRelation.status==='生效中'?'ok':'failed'">{{activeRelation.status}}</span></dd><dt>创建人</dt><dd>{{activeRelation.operator}}</dd><dt>创建时间</dt><dd>{{activeRelation.createdAt}}</dd><dt>来源</dt><dd>{{activeRelation.origin}}</dd><template v-if="activeRelation.status==='已撤销'"><dt>撤销原因</dt><dd>{{activeRelation.revokeReason || '未填写'}}</dd></template></dl>
      <section v-if="activeRelation.status==='生效中'&&can('relation_revoke')" class="revoke-preview"><b>撤销关联关系</b><textarea v-model="revokeReason" placeholder="撤销原因（选填）" rows="3"></textarea><button @click="revokeActiveRelation">确认撤销关系</button></section>
    </aside>
    </div>

    <div v-if="toast" class="toast" :class="`toast-${toastKind}`"><template v-if="toastKind==='success'">✓ </template>{{ toast }}</div>
    <div v-if="showLogin" class="login-stage">
      <section class="login-card" role="dialog" aria-modal="true" aria-labelledby="login-title">
        <div class="login-brand"><img class="brand-mark" :src="brandLogoUrl" alt="" width="31" height="31" /><b>视觉资产库</b></div>
        <h1 id="login-title">登录</h1>
        <label>用户名<input v-model="loginUsername" autofocus autocomplete="username" @keyup.enter="login" /></label><label>密码<input v-model="loginPassword" type="password" autocomplete="current-password" @keyup.enter="login" /></label>
        <div class="login-option"><label><input v-model="loginRemember" type="checkbox" /> 保持登录</label></div>
        <p v-if="loginError" class="form-error">{{loginError}}</p>
        <button class="primary full" :disabled="loginBusy" @click="login">{{loginBusy?'正在登录…':'登录'}}</button>
      </section>
    </div>

    <div v-if="uploadOpen" class="modal-stage">
      <section class="upload-dialog">
        <button class="close" @click="hideUpload">×</button><h2>上传素材</h2><p class="upload-hints"><span>单文件大小上限为 10 GB</span><span>压缩文件：默认作为压缩文件原格式保存</span><span>图片+标注：按 CVAT 数据集包解析后保存</span></p>
        <section v-if="resumableUploadsLoading||resumableUploads.length" class="resumable-uploads"><div><b>可继续的上传</b><small>重新选择同名同大小文件后，将从已完成分片继续。</small></div><p v-if="resumableUploadsLoading">正在读取未完成上传…</p><article v-for="item in resumableUploads" :key="item.upload_session_id"><div><b :title="item.filename">{{item.filename}}</b><span>{{formatStorageSize(item.size)}} · 已完成 {{item.progress}}%</span><i><em :style="{width:`${item.progress}%`}"></em></i></div><button class="danger-inline" @click="cancelResumableUpload(item)">取消任务</button></article></section>
        <label class="file-select-button"><input type="file" multiple @change="chooseFile" /><span>点击选择文件</span></label>
        <div v-if="uploadFiles.length" class="selected-files"><article v-for="file in uploadFiles" :key="uploadFileKey(file)" class="selected-file"><div><b>{{file.name}}</b><small>{{(file.size/1024/1024).toFixed(1)}} MB · {{uploadTypeStatus(file)}}</small></div><select v-model="uploadTypeOverrides[uploadFileKey(file)]" aria-label="选择资产类型" @change="uploadConflictResult=null"><option value="" disabled>选择类型</option><option value="image">图片</option><option value="video">视频</option><option value="annotation">标注</option><option value="model">模型</option><option value="archive">压缩文件</option><option value="image_annotation">图片+标注</option><option value="other">其他</option></select><button type="button" aria-label="移除文件" title="移除" :disabled="uploadBusy" @click="removeUploadFile(file)">×</button></article></div>
        <div v-if="uploadFiles.length" class="upload-tag-tools"><button class="secondary" type="button" @click="openBatchTag('upload')">＋ 添加标签</button><div v-if="uploadTagEntries.length" class="upload-tag-list"><span v-for="tag in uploadTagEntries" :key="`${tag.key}-${tag.value}`"><b>{{tag.label}}</b>：{{tag.value}}<button type="button" :aria-label="`删除${tag.label}标签${tag.value}`" @click="removeUploadTag(tag.key,tag.value)">×</button></span></div></div>
                <div v-if="uploadConflictResult" class="upload-conflicts"><div class="upload-conflict-tree"><section v-for="group in uploadConflictGroups" :key="group.asset_type"><button class="upload-conflict-group" type="button" @click="uploadConflictExpanded=uploadConflictExpanded===group.asset_type?'':group.asset_type"><span><i>{{uploadTypeLabels[group.asset_type]||group.asset_type}}</i><b>{{uploadTypeLabels[group.asset_type]||group.asset_type}}</b></span><strong>{{group.items?.length||group.count}} 项 {{uploadConflictExpanded===group.asset_type?'⌃':'⌄'}}</strong></button><div v-if="uploadConflictExpanded===group.asset_type" class="upload-conflict-items"><button v-for="(item,index) in group.items" :key="item.id" type="button" @click="openUploadConflictAsset(item,index)"><span><b>{{item.name}}</b><small>{{(Number(item.size||0)/1024/1024).toFixed(1)}} MB · {{item.match_kind==='content'?'内容重复':item.match_kind==='name_and_content'?'名称和内容重复':'名称重复'}}</small></span><em v-if="item.has_active_relations">有关联关系</em><i>详情 ›</i></button></div></section></div><p>存在共{{uploadConflictResult.total}}项同名或内容重复文件，请选择：</p><div class="upload-conflict-actions"><button v-if="can('asset_delete')&&uploadConflictResult.items?.some((item:any)=>item.overwrite_target_id)" class="secondary" type="button" @click="overwriteUploadFiles">覆盖原文件</button><button class="primary" type="button" @click="performUpload('rename')">重命名并上传</button></div><small v-if="!can('asset_delete')">当前角色不能覆盖原文件，请使用重命名并上传。</small></div>
        <div v-if="uploadBusy" class="upload-meter"><i :style="{width:`${uploadProgress}%`}"></i></div><p v-if="uploadBusy" class="upload-count">{{uploadPaused?'上传已暂停':'正在上传'}} · 已处理 {{uploadCompleted}} / {{uploadFiles.length}} 项</p><p v-if="uploadError" class="form-error">{{uploadError}}</p>
        <p v-if="uploadFiles.length" class="upload-file-total">共{{uploadFiles.length}}项文件</p><div class="dialog-actions"><button class="secondary" @click="hideUpload">{{uploadBusy?'转入后台':'取消'}}</button><button v-if="uploadBusy" class="secondary" @click="uploadPaused?resumeUpload():pauseUpload()">{{uploadPaused?'继续上传':'暂停上传'}}</button><button v-if="!uploadConflictResult" class="primary" :disabled="uploadBusy||uploadConflictChecking" @click="uploadAsset">{{uploadBusy?'正在上传…':uploadConflictChecking?'正在检查…':uploadError&&uploadFiles.length?'仅重试失败项':'开始上传'}}</button></div>
      </section>
    </div>
    <button v-if="uploadBusy&&!uploadOpen" class="upload-background-status" @click="showBackgroundUpload"><span>后台上传 {{uploadCompleted}} / {{uploadFiles.length}}</span><i><em :style="{width:`${uploadProgress}%`}"></em></i><b>{{uploadProgress}}%</b></button>
    <div v-if="myPermissionsOpen" class="modal-stage"><section class="upload-dialog compact-dialog permission-summary-dialog"><button class="close" @click="myPermissionsOpen=false">×</button><h2>我的权限</h2><p>当前角色：{{roleText(myPermissionSummary?.role||'')}}</p><section><b>可访问菜单</b><div><span v-for="item in myPermissionSummary?.menus||[]" :key="item.key">{{item.name}}</span></div></section><section><b>可执行操作</b><div><span v-for="item in myPermissionSummary?.actions||[]" :key="item.key">{{item.name}}</span><small v-if="!myPermissionSummary?.actions?.length">当前角色仅可查看</small></div></section><small>权限更新时间：{{myPermissionSummary?.updated_at?new Date(myPermissionSummary.updated_at).toLocaleString('zh-CN'):'使用角色默认权限'}}</small><div class="dialog-actions"><button class="primary" @click="myPermissionsOpen=false">关闭</button></div></section></div>
    <div v-if="permissionTemplateOpen" class="modal-stage"><section class="upload-dialog compact-dialog permission-template-dialog"><button class="close" @click="permissionTemplateOpen=false">×</button><div class="dialog-title-actions"><div><h2>可复用角色</h2><p>选择角色快速创建用户，也可以维护团队自己的角色。</p></div><button v-if="can('role_manage')" class="primary" @click="openNewRoleTemplate">＋ 新建角色</button></div><div class="permission-template-list"><article v-for="template in permissionTemplates" :key="template.id||template.key"><button @click="openNewUserFromTemplate(template)"><b>{{template.name}}</b><small>{{template.description||`${template.menu_permissions.length} 个菜单 · ${template.action_permissions.length} 项操作`}}</small></button><div v-if="!template.built_in&&can('role_manage')"><button @click="openEditRoleTemplate(template)">编辑</button><button class="danger-inline" @click="removeRoleTemplate(template)">删除</button></div></article></div><div class="dialog-actions"><button class="secondary" @click="permissionTemplateOpen=false">关闭</button></div></section></div>
    <div v-if="roleEditorOpen" class="modal-stage"><section class="upload-dialog compact-dialog role-editor-dialog"><button class="close" @click="roleEditorOpen=false">×</button><h2>{{editingRoleTemplateId?'编辑角色':'新建角色'}}</h2><div class="form-stack"><label>角色名称<input v-model="roleTemplateDraft.name" maxlength="50" placeholder="例如：质检负责人" /></label><label>角色说明<input v-model="roleTemplateDraft.description" maxlength="200" placeholder="说明适用人员和职责" /></label></div><fieldset class="permission-groups" aria-label="菜单与操作权限"><div class="permission-section-head"><strong>菜单与操作权限</strong><div class="permission-bulk-toolbar"><button type="button" class="secondary" @click="selectAllRoleTemplatePermissions">全选</button><button type="button" class="secondary" @click="clearAllRoleTemplatePermissions">取消全选</button></div></div><div class="permission-groups-list"><section v-for="group in permissionGroups" :key="group.key" class="permission-menu-group" :class="{enabled:roleTemplateMenuEnabled(group.key)}"><button type="button" class="permission-menu-title" :class="{allowed:roleTemplateMenuEnabled(group.key)}" @click="toggleRoleTemplateMenu(group.key)"><span>{{group.name}}</span><b>{{roleTemplateMenuEnabled(group.key)?'✓':'×'}}</b></button><div v-if="group.actions.length" class="permission-menu-actions"><button v-for="action in group.actions" :key="action.key" type="button" :class="{allowed:roleTemplateActionEnabled(action.key)}" :disabled="!roleTemplateMenuEnabled(group.key)" @click="toggleRoleTemplateAction(action)"><span>{{action.name}}</span><b>{{roleTemplateActionEnabled(action.key)?'✓':'×'}}</b></button></div><small v-else>此菜单没有单独的操作权限</small></section></div></fieldset><div class="dialog-actions"><button class="secondary" @click="roleEditorOpen=false">取消</button><button class="primary" @click="saveRoleTemplate">保存角色</button></div></section></div>
    <PermissionImpactDialog v-if="permissionImpactOpen" :impact="permissionImpact" :busy="permissionImpactBusy" :menu-name="permissionMenuName" :action-name="permissionActionName" @cancel="closePermissionImpact" @confirm="confirmPermissionImpact" />
    <div v-if="columnSettingsOpen" class="modal-stage"><section class="upload-dialog compact-dialog column-settings-dialog"><button class="close" @click="columnSettingsOpen=false">×</button><h2>素材库列设置</h2><p>选择表格中需要展示的信息，名称列固定显示。</p><div class="column-option-list"><button v-for="column in assetColumnDefinitions" :key="column.key" type="button" :disabled="column.required" :class="{active:assetColumns.includes(column.key)}" @click="toggleAssetColumn(column.key)"><span>{{column.label}}</span><b>{{assetColumns.includes(column.key)?'✓':'×'}}</b></button></div><div class="dialog-actions"><button class="primary" @click="columnSettingsOpen=false">完成</button></div></section></div>
    <div v-if="batchTagOpen" class="modal-stage">
      <section class="upload-dialog compact-dialog batch-tag-dialog" role="dialog" aria-modal="true" aria-label="素材标签"><button class="close" @click="batchTagOpen=false">×</button><h2>为 {{batchTagTarget==='upload'?uploadFiles.length:batchTagTarget==='detail'?1:selectedCount}} 项素材{{batchTagAction==='add'?'添加':'删除'}}标签</h2>
        <div class="upload-fields batch-tag-fields">
          <div class="batch-tag-picker"><span>标签</span><TagOptionSelect v-model="batchTagKey" label="标签" :options="batchTagOptions" searchable @change="changeBatchTagKey" /></div>
          <div class="batch-tag-value-field"><span>标签值</span><TagOptionSelect v-model="batchTagValue" label="标签值" :options="batchTagValueOptions" placeholder="请选择标签值" searchable @change="changeBatchTagValue" /><input v-if="batchTagNewMode" v-model="batchTagNewValue" aria-label="新标签值" maxlength="100" placeholder="输入新标签值" autofocus /><small v-if="batchTagNewMode&&batchTagValueDuplicate" class="batch-tag-error">标签值已存在，请选择已有标签值</small><small v-else-if="batchTagNewMode">新标签值会同时保存到标签管理</small><p v-else-if="!selectedTagDefinition(batchTagKey)?.values?.length&&batchTagAction==='remove'" class="batch-tag-no-values">暂无可用标签值。</p></div>
        </div><div class="dialog-actions"><button class="secondary" :disabled="batchTagBusy" @click="batchTagOpen=false">取消</button><button class="primary" :disabled="batchTagBusy||(batchTagNewMode?(!batchTagNewValue.trim()||batchTagValueDuplicate):!batchTagValue.trim())" @click="applyBatchTag">{{batchTagBusy?'保存中…':batchTagAction==='add'?'添加标签':'删除标签'}}</button></div></section>
    </div>
    <div v-if="collectionOpen" class="modal-stage"><section class="upload-dialog compact-dialog"><button class="close" @click="collectionOpen=false">×</button><h2>用 {{selectedCount}} 项素材创建数据集</h2><div class="form-stack"><label>名称<input v-model="collectionName" maxlength="120" placeholder="例如 helmet_train_v1" /></label><label>说明<textarea v-model="collectionDescription" rows="3" maxlength="1000" /></label><label class="inline-check"><input v-model="collectionFreeze" type="checkbox" /> 创建后冻结，作为不可变训练集快照</label></div><div class="dialog-actions"><button class="secondary" @click="collectionOpen=false">取消</button><button class="primary" @click="createCollection">创建数据集</button></div></section></div>
    <div v-if="exportOpen" class="modal-stage"><section class="upload-dialog compact-dialog" role="dialog" aria-modal="true" aria-labelledby="asset-export-title"><button class="close" :disabled="exportBusy" aria-label="关闭导出弹窗" @click="exportOpen=false">×</button><h2 id="asset-export-title">导出素材</h2><p>已选 {{exportSelectedCount}} 项素材</p><div v-if="exportAnnotationCount" class="form-stack"><label>关联标注<select v-model="exportAnnotationChoice" :disabled="exportBusy"><option value="exclude">不导出关联标注</option><option value="include">导出关联标注</option></select></label><small>所选素材已关联 {{exportAnnotationCount}} 项标注；</small></div><div class="dialog-actions"><button class="secondary" :disabled="exportBusy" @click="exportOpen=false">取消</button><button class="primary" :disabled="exportBusy" @click="confirmAssetExport">{{exportBusy?'创建中…':'确认导出'}}</button></div></section></div>
    <div v-if="savedViewOpen" class="modal-stage"><section class="upload-dialog compact-dialog"><button class="close" @click="savedViewOpen=false">×</button><h2>{{editingViewId?'修改保存视图':'保存视图'}}</h2><div class="form-stack"><label>视图名称<input v-model="savedViewName" maxlength="100" autofocus @keyup.enter="saveCurrentView" /></label><label>共享范围<select v-model="savedViewScope"><option value="private">仅自己可见</option><option value="team">团队成员可见</option></select></label></div><div class="dialog-actions"><button class="secondary" @click="savedViewOpen=false">取消</button><button class="primary" @click="saveCurrentView">{{editingViewId?'保存修改':'保存视图'}}</button></div></section></div>
    <div v-if="batchResultOpen" class="modal-stage"><section class="upload-dialog batch-result-dialog"><button class="close" @click="batchResultOpen=false">×</button><h2>{{batchResultTitle}}</h2><div class="batch-result-summary"><span class="success">成功 {{batchResult.succeeded_count}} 项</span><span :class="{failed:batchResult.failed_count}">失败 {{batchResult.failed_count}} 项</span></div><div class="batch-result-list"><div v-for="item in batchResult.details" :key="`${item.id}-${item.status}`" :class="item.status"><b :title="item.name">{{item.name}}</b><span>{{item.status==='succeeded'?'成功':'失败'}}</span><small>{{item.message}}</small></div><p v-if="!batchResult.details.length">暂无可展示的结果明细</p></div><small v-if="batchResult.details_truncated" class="result-truncated">数据量较大，仅展示前 1000 项明细</small><div class="dialog-actions"><button class="primary" @click="batchResultOpen=false">完成</button></div></section></div>
    <div v-if="tagOpen" class="modal-stage"><section class="upload-dialog compact-dialog tag-dialog"><button class="close" @click="tagOpen=false">×</button><h2>{{editingTagKey?'修改标签字段':'新建标签字段'}}</h2><div class="form-stack"><label>标签名称<input v-model="newTag.name" maxlength="50" placeholder="例如 天气" /></label><label>备注<input v-model="newTag.remark" maxlength="1000" placeholder="请输入备注（选填）" /></label><div class="tag-values-editor"><div class="field-label"><span>标签值</span><button class="add-value" type="button" @click="addTagValue">＋ 新增</button></div><p v-if="!tagValueRows.length" class="value-empty">暂无标签值，点击“新增”添加</p><div v-for="row in tagValueRows" :key="row.id" class="tag-value-row"><input v-model="row.value" :class="{duplicate:duplicateTagValueIds.has(row.id)}" :disabled="!row.editing" placeholder="请输入标签值" @keyup.enter="row.editing=false" /><button type="button" @click="toggleTagValueEdit(row)">{{row.editing?'完成':'修改'}}</button><button class="remove-value" type="button" @click="removeTagValue(row.id)">删除</button></div><small v-if="duplicateTagValueIds.size" class="tag-value-error">标签值不能重复</small></div><label class="color-field">颜色<div class="color-control"><label class="color-picker-button" title="点击选择颜色"><span class="color-swatch large" :style="{background:newTag.color}"></span><span>选择颜色</span><input v-model="tagPickerColor" type="color" aria-label="选择颜色" @change="applyPickerColor" /></label><input v-model="newTag.color" class="color-code" aria-label="颜色值" maxlength="7" placeholder="#64748B" /></div></label><label class="inline-check"><input v-model="newTag.free_input" type="checkbox" /> 允许输入枚举以外的值</label></div><div class="dialog-actions"><button class="secondary" @click="tagOpen=false">取消</button><button class="primary" :disabled="Boolean(duplicateTagValueIds.size)" @click="createTag">保存标签</button></div></section></div>
    <ConfirmationDialog v-if="confirmOpen" :title="confirmTitle" :message="confirmMessage" :action-text="confirmActionText" :busy="confirmBusy" :usage-impact="confirmUsageImpact" :delete-stage="deleteConfirmationStage" @cancel="cancelConfirmation" @confirm="runConfirmedAction" />
    <div v-if="userOpen" class="modal-stage"><section class="upload-dialog compact-dialog user-dialog"><button class="close" @click="userOpen=false">×</button><h2>{{editingUserId?'编辑用户':'新增用户'}}</h2><div class="form-stack"><label>用户名<input v-model="newUser.username" autocomplete="off" maxlength="50" placeholder="3–50 位英文、数字、下划线、点或连字符" /></label><label>{{editingUserId?'新密码（留空则不修改）':'初始密码'}}<input v-model="newUser.password" type="password" autocomplete="new-password" minlength="8" maxlength="128" placeholder="8–128 个字符" /></label><label>角色<select v-model="newUser.role" @change="onUserRoleChange"><option v-for="role in roleDefinitions" :key="role.key" :value="role.key">{{role.name}}</option><option v-for="role in permissionTemplates.filter(item=>!item.built_in)" :key="role.id" :value="`template:${role.id}`">{{role.name}}</option><option value="custom">临时自定义</option></select></label></div><fieldset class="permission-groups" aria-label="菜单与操作权限"><div class="permission-section-head"><strong>菜单与操作权限</strong><div v-if="newUser.role==='custom'" class="permission-bulk-toolbar"><button type="button" class="secondary" @click="selectAllUserPermissions">全选</button><button type="button" class="secondary" @click="clearAllUserPermissions">取消全选</button></div></div><p>{{newUser.role==='custom'?'点击菜单和操作权限可进行调整':'当前角色的权限明细'}}</p><div class="permission-groups-list"><section v-for="group in permissionGroups" :key="group.key" class="permission-menu-group" :class="{enabled:userMenuEnabled(group.key)}"><button type="button" class="permission-menu-title" :class="{allowed:userMenuEnabled(group.key)}" :disabled="newUser.role!=='custom'" @click="toggleUserMenu(group.key)"><span>{{group.name}}</span><b :aria-label="userMenuEnabled(group.key)?'有权限':'无权限'">{{userMenuEnabled(group.key)?'✓':'×'}}</b></button><div v-if="group.actions.length" class="permission-menu-actions"><button v-for="action in group.actions" :key="action.key" type="button" :class="{allowed:userActionEnabled(action.key)}" :disabled="newUser.role!=='custom'||!userMenuEnabled(group.key)" @click="toggleUserAction(action)"><span>{{action.name}}</span><b :aria-label="userActionEnabled(action.key)?'有权限':'无权限'">{{userActionEnabled(action.key)?'✓':'×'}}</b></button></div><small v-else>此菜单没有单独的操作权限</small></section></div></fieldset><label v-if="editingUserId" class="user-status-field">账号状态<select v-model="newUser.status"><option value="active">正常</option><option value="disabled">已停用</option></select></label><div class="dialog-actions"><button class="secondary" @click="userOpen=false">取消</button><button class="primary" @click="createUser">{{editingUserId?'保存修改':'创建用户'}}</button></div></section></div>
      <div v-if="mediaViewerOpen && viewerAsset" class="media-viewer" @click.self="closeMediaViewer"><div class="media-viewer-tools"><button aria-label="缩小" title="缩小" :disabled="mediaViewerZoom<=.25" @click="changeMediaViewerZoom(-.25)">−</button><b>{{Math.round(mediaViewerZoom*100)}}%</b><button aria-label="放大" title="放大" :disabled="mediaViewerZoom>=4" @click="changeMediaViewerZoom(.25)">＋</button><button v-if="viewerAsset.type==='图片' && !pickerPreviewAsset" class="annotation-toggle" :class="{active:mediaViewerAnnotations}" @click="mediaViewerAnnotations=!mediaViewerAnnotations">{{mediaViewerAnnotations?'隐藏标注':'显示标注'}}</button></div><button class="media-viewer-close" aria-label="关闭大图" @click="closeMediaViewer">×</button><div class="media-viewer-scroll"><div v-if="viewerAsset.type==='图片'" class="original-media" :style="originalMediaStyle"><img :src="viewerAsset.download_url||viewerAsset.preview_url" :alt="viewerAsset.name" /><svg v-if="!pickerPreviewAsset && mediaViewerAnnotations && activeAnnotationSource?.items?.length" class="annotation-layer" viewBox="0 0 100 100" preserveAspectRatio="none"><g v-for="item in activeAnnotationSource.items" :key="item.id"><polygon v-for="(polygon,index) in item.polygons || []" :key="`${item.id}-${index}`" :points="polygonPoints(polygon)" :fill="annotationColor(item.label)" fill-opacity=".18" :stroke="annotationColor(item.label)" vector-effect="non-scaling-stroke" /><rect :x="item.bbox.x*100" :y="item.bbox.y*100" :width="item.bbox.width*100" :height="item.bbox.height*100" fill="none" :stroke="annotationColor(item.label)" vector-effect="non-scaling-stroke" /><text v-if="item.label&&item.label!=='未命名类别'" :x="item.bbox.x*100" :y="Math.max(3,item.bbox.y*100)" :fill="annotationColor(item.label)" vector-effect="non-scaling-stroke">{{item.label}}</text></g></svg></div><video v-else :src="viewerAsset.download_url" :poster="viewerAsset.preview_url" :style="originalMediaStyle" controls autoplay>当前浏览器不支持播放此视频</video></div></div>
    <div v-if="formatOpen" class="modal-stage"><section class="upload-dialog compact-dialog tag-dialog"><button class="close" @click="formatOpen=false">×</button><h2>{{editingFormatType?'修改格式':'新增格式'}}</h2><div class="form-stack"><label>素材类型<select v-if="!editingFormatType" v-model="newFormatType"><option v-for="type in availableFormatTypes" :key="type" :value="type">{{assetTypeLabels[type]}}</option></select><input v-else :value="assetTypeLabels[editingFormatType]" disabled /></label><label>备注<input v-model="formatRemark" maxlength="200" placeholder="请输入备注" /></label><div class="tag-values-editor"><div class="field-label"><span>文件格式</span><button class="add-value" type="button" @click="addFormatValue">＋ 新增</button></div><p v-if="!formatValueRows.length" class="value-empty">暂无文件格式，点击“新增”添加</p><div v-for="row in formatValueRows" :key="row.id" class="tag-value-row"><input v-model="row.value" :disabled="row.protected || !row.editing" placeholder="例如 .jpg" @keyup.enter="row.editing=false" /><template v-if="!row.protected"><button type="button" @click="toggleFormatValueEdit(row)">{{row.editing?'完成':'修改'}}</button><button class="remove-value" type="button" @click="removeFormatValue(row.id)">删除</button></template></div></div></div><div class="dialog-actions"><button class="secondary" @click="formatOpen=false">取消</button><button class="primary" @click="saveFormat">保存格式</button></div></section></div>
    <div v-if="relationPickerOpen" class="modal-stage"><section class="upload-dialog relation-picker-dialog"><button class="close" @click="relationPickerOpen=false">×</button><h2>{{relationPickerContext==='model'?'选择模型':'选择关联素材'}}</h2>
      <div class="relation-picker-layout"><aside class="picker-filters"><label>搜索<input v-model="relationPickerQuery" placeholder="名称或备注" /></label><label v-if="relationPickerContext==='model-target'">资产类型<select v-model="relationPickerType"><option value="">全部类型</option><option value="image">图片</option><option value="video">视频</option><option value="annotation">标注</option><option value="archive">压缩文件</option><option value="collection">数据集</option></select></label><button v-if="relationPickerType!=='collection'" class="untagged-filter picker-untagged-filter" :class="{active:relationPickerNoTags}" @click="relationPickerNoTags=!relationPickerNoTags">无标签</button><div v-if="relationPickerType!=='collection'" class="advanced-head"><div><b>高级筛选条件</b><small>多个条件可组合</small></div><button @click="addPickerRule">＋ 条件</button></div><div v-if="relationPickerType!=='collection'" class="match-mode"><span>符合</span><button :class="{active:relationPickerMatch==='all'}" @click="relationPickerMatch='all'">全部</button><button :class="{active:relationPickerMatch==='any'}" @click="relationPickerMatch='any'">任一</button></div><div v-if="relationPickerType!=='collection'" class="picker-filter-rules"><div v-for="rule in relationPickerRules" :key="rule.id" class="picker-filter-rule"><select v-model="rule.tag" @change="changeRuleTag(rule)"><option v-for="field in filterDefinitions" :key="field.key" :value="field.key">{{field.label}}</option></select><select v-model="rule.operator" @change="changeRuleOperator(rule)"><template v-if="isTimeFilter(rule.tag)"><option value="equals">等于</option><option value="lt">小于</option><option value="gt">大于</option><option value="between">位于</option></template><template v-else><option value="equals">等于</option><option v-if="rule.tag!=='remark'" value="notEquals">不等于</option><option value="contains">包含</option><option value="notContains">不包含</option></template></select><div v-if="isTimeFilter(rule.tag)" class="filter-time-values" :class="{range:rule.operator==='between'}"><input v-model="rule.value" type="datetime-local" step="1" /><span v-if="rule.operator==='between'">至</span><input v-if="rule.operator==='between'" v-model="rule.valueEnd" type="datetime-local" step="1" :min="nextDateTimeValue(rule.value)" /></div><select v-else-if="selectedFilterDefinition(rule.tag)?.values?.length&&!selectedFilterDefinition(rule.tag)?.free_input" v-model="rule.value"><option value="" disabled>请选择</option><option v-for="value in selectedFilterDefinition(rule.tag)?.values" :key="value" :value="value">{{value}}</option></select><input v-else v-model="rule.value" placeholder="请输入值" /><button class="remove-rule" @click="relationPickerRules=relationPickerRules.filter(item=>item.id!==rule.id)">×</button></div></div><button class="apply-filter" @click="applyPickerFilters">应用筛选</button></aside>
      <div class="picker-results"><div v-if="relationPickerContext==='model-target'" class="picker-selection-tools"><b>已选 {{relationPickerSelection.length}} 项</b><button v-if="relationPickerSelection.length" @click="relationPickerSelection=[]">取消选择</button><button @click="selectPickerPage">全选</button><button @click="invertPickerPage">反选</button></div><div v-if="relationPickerContext==='model-target'&&relationPickerSelection.length" class="picker-selected-list"><button v-for="item in relationPickerSelection" :key="item.id" @click="togglePickerItem(item)">{{item.name}} ×</button></div><div v-if="relationPickerLoading" class="picker-empty">正在加载…</div><div v-else-if="relationPickerItems.length" class="picker-list relation-picker-table"><div class="picker-list-head"><span>格式</span><span>名称</span><span>备注</span><span>标签</span><span></span></div><button v-for="item in relationPickerItems" :key="item.id" :class="{selected:relationPickerSelectedIds.includes(String(item.id)),self:isPickerItemSelf(item)}" :disabled="isPickerItemSelf(item)" :title="isPickerItemSelf(item)?'不能选择素材自身':''" @click="togglePickerItem(item)"><span class="picker-format" :title="pickerFormat(item)"><img v-if="['image','video'].includes(item.type)&&item.preview_url" :src="item.preview_url" :alt="item.name" title="点击查看原分辨率文件" @click.stop="openPickerMedia(item)" /><em>{{pickerFormat(item)}}</em></span><b :title="item.name">{{item.name}}</b><small :title="item.remark||'—'">{{item.remark||'—'}}</small><small :title="pickerTagsText(item)">{{pickerTagsText(item)}}</small><i>{{isPickerItemSelf(item)?'不可选':relationPickerSelectedIds.includes(String(item.id))?'✓':'○'}}</i></button></div><div v-else class="picker-empty">没有匹配的素材</div><div class="picker-pagination"><span>共 {{relationPickerTotal}} 项</span><label>每页 <select v-model="relationPickerPageSize" @change="relationPickerPage=1;loadRelationPicker()"><option :value="20">20</option><option :value="50">50</option><option :value="100">100</option><option :value="200">200</option><option :value="0">全部</option></select></label><button :disabled="relationPickerPage===1" @click="relationPickerPage--;loadRelationPicker()">‹</button><b>第 {{relationPickerPage}} / {{relationPickerPages}} 页</b><button :disabled="relationPickerPage===relationPickerPages" @click="relationPickerPage++;loadRelationPicker()">›</button></div></div></div><div class="dialog-actions"><button class="secondary" @click="relationPickerOpen=false">取消</button><button class="primary" @click="storePickerSelection">完成选择</button></div></section></div>
    <div v-if="relationPreviewOpen" class="modal-stage"><section class="upload-dialog relation-preview-dialog" :class="{'is-scrolling':relationPreviewScrolling}" @scroll.passive="showRelationPreviewScrollbar"><button class="close" :disabled="relationSubmitting" aria-label="关闭关联预检" @click="closeRelationPreview">×</button><div v-if="autoRelationLoading" class="state-panel" role="status"><div class="spinner"></div><b>正在匹配未关联的标注…</b></div><template v-else><h2>{{relationPreviewKind==='auto'?'自动关联结果':'关系预览'}}</h2><p v-if="relationPreviewKind==='auto'" class="auto-match-result">本次共匹配成功 <b>{{relationPreview?.counts?.ready||0}}</b> 组图片与标注，请确认是否建立关联关系。各类明细最多展示 100 条，确认时会处理全部匹配项。</p><div v-if="relationDatasetEffects.length" class="relation-dataset-effects"><b>当前数据集标注变更</b><p v-for="effect in relationDatasetEffects" :key="effect.dataset_id">{{effect.dataset_name}}：加入 {{effect.added}} 项，移出 {{effect.removed}} 项</p></div><div v-if="relationVersionId&&relationPreview?.ready?.length" class="relation-dataset-effects">所选版本包含 {{relationPreview.ready[0].version_members||0}} 项素材；模型仅关联该版本。</div><div class="preview-summary"><article class="ready"><b>{{relationPreview?.counts?.ready||0}}</b><span>{{relationPreviewKind==='auto'?'匹配成功':'可以建立'}}</span></article><article><b>{{relationPreview?.counts?.existing||0}}</b><span>已存在</span></article><article v-if="relationPreviewKind==='auto'" class="warn"><b>{{(relationPreview?.counts?.image_conflicts||0)+(relationPreview?.counts?.annotation_conflicts||0)}}</b><span>重名冲突</span></article><article class="warn"><b>{{relationPreviewKind==='auto'?(relationPreview?.counts?.unmatched_images||0)+(relationPreview?.counts?.unmatched_annotations||0):relationPreview?.counts?.invalid||0}}</b><span>{{relationPreviewKind==='auto'?'未匹配':'无效关系'}}</span></article></div><div class="preview-groups" :class="{'is-scrolling':relationPreviewScrolling}" @scroll.passive="showRelationPreviewScrollbar"><section v-if="relationPreview?.ready?.length"><h3>{{relationPreviewKind==='auto'?'匹配成功':'可以建立'}}</h3><p v-for="item in relationPreview.ready.slice(0,100)" :key="item.relation?.source_id||item.source.id">{{item.source.name}} → {{item.target.name}}</p></section><section v-if="relationPreview?.existing?.length"><h3>已存在</h3><p v-for="item in relationPreview.existing.slice(0,100)" :key="item.existing_relation_id||item.source.id">{{item.source.name}} → {{item.target.name}}</p></section><section v-if="relationPreviewKind==='auto'&&relationPreview?.image_conflicts?.length"><h3>图片重名</h3><p v-for="item in relationPreview.image_conflicts" :key="item.stem">{{item.stem}}（{{item.item_count ?? item.items.length}} 项）</p></section><section v-if="relationPreviewKind==='auto'&&relationPreview?.annotation_conflicts?.length"><h3>标注重名</h3><p v-for="item in relationPreview.annotation_conflicts" :key="item.stem">{{item.stem}}（{{item.item_count ?? item.items.length}} 项）</p></section><section v-if="relationPreviewKind==='auto'&&relationPreview?.unmatched_images?.length"><h3>未匹配图片</h3><p v-for="item in relationPreview.unmatched_images" :key="item.id">{{item.name}}</p></section><section v-if="relationPreviewKind==='auto'&&relationPreview?.unmatched_annotations?.length"><h3>未匹配标注</h3><p v-for="item in relationPreview.unmatched_annotations" :key="item.id">{{item.name}}</p></section><section v-if="relationPreview?.invalid?.length"><h3>无效或已删除</h3><p v-for="(item,index) in relationPreview.invalid" :key="item.id||index">{{item.source?.name||item.id||item.relation?.source_id}}：{{item.message}}</p></section></div><div class="dialog-actions"><button class="secondary" :disabled="relationSubmitting" @click="closeRelationPreview">{{relationPreviewKind==='auto'?'取消':'返回调整'}}</button><button class="primary" :disabled="!relationPreview?.ready?.length||relationSubmitting" @click="confirmRelationPreview">{{relationSubmitting?'正在提交…':relationPreviewKind==='auto'?`确认关联 ${relationPreview?.ready?.length||0} 组`:`确认建立 ${relationPreview?.ready?.length||0} 条关系`}}</button></div></template></section></div>
  </div>
</template>
