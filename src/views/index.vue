<template>
  <div class="dashboard-container" :class="{ 'rock-workspace': showRockWorkspaceShell, 'platform-workspace': showPlatformWorkspaceShell, 'rock-research-data': rockDirectoryNode === 'research' }"
    :data-construction-review-stage="constructionReviewStage">
    <div class="globe-layer">
      <DTGlobe :center-orbit-on-pivot="!activeScene || isWorkfaceScene" />
    </div>
    <div v-if="showFramedWorkspaceShell" class="rock-viewport-rim" aria-hidden="true"></div>

    <header class="tech-header">
      <div class="header-left">
        <div class="title-container">
          <div class="logo-text">钻爆法隧洞群施工数字孪生系统</div>
        </div>
      </div>

      <!-- 中部：主导航栏 -->
      <div class="header-center">
        <OverviewHUD
          :active-scene="activeScene"
          :scenes="SCENE_DEFS_LIST"
          :show-back-to-overview="!['workface', 'support', 'dispatch'].includes(activeScene ?? '')"
          @select-scene="handleSelectScene"
          @back-to-overview="handleBackToOverview"
        />
      </div>

      <div class="header-right">
        <button
          type="button"
          class="header-icon-btn"
          :class="{ active: showTaskWorkflow }"
          title="任务运行记录"
          aria-label="任务运行记录"
          @click="showTaskWorkflow = !showTaskWorkflow"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h10M7 12h10M7 19h10"></path><circle cx="4" cy="5" r="1.2"></circle><circle cx="4" cy="12" r="1.2"></circle><circle cx="4" cy="19" r="1.2"></circle></svg>
        </button>
        <div v-if="!isModelViewMode" class="header-tools-entry">
          <button type="button" class="header-icon-btn" title="工具栏" aria-label="工具栏">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10M18 7h2M4 12h2M10 12h10M4 17h7M15 17h5"></path><circle cx="16" cy="7" r="2"></circle><circle cx="8" cy="12" r="2"></circle><circle cx="13" cy="17" r="2"></circle></svg>
          </button>
          <div class="header-tools-dropdown">
            <Toolbar
              dropdown
              :active-tool="activeTool"
              @toggle-tool="handleToggleTool"
              @action="handleToolAction"
            />
          </div>
        </div>
        <div class="header-search-entry">
          <button
            type="button"
            class="header-icon-btn"
            :class="{ active: showMileageSearch, disabled: !mileageSearchEnabled }"
            :disabled="!mileageSearchEnabled"
            :title="mileageSearchEnabled ? '里程搜索' : '当前版块暂不支持里程搜索'"
            aria-label="里程搜索"
            @click="showMileageSearch = !showMileageSearch"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"></circle><path d="m16 16 4 4"></path></svg>
          </button>
          <div v-if="showMileageSearch && mileageSearchEnabled" class="header-search-popover">
            <MileageSearchBar popup />
          </div>
        </div>
        <router-link to="/admin" class="header-icon-btn user-entry" title="管理后台" aria-label="管理后台">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.5"></circle><path d="M5.5 20c.5-4 2.7-6 6.5-6s6 2 6.5 6"></path></svg>
        </router-link>
        <div class="date-time-group">
          <div class="time">{{ timeStr }}</div>
          <div class="date">{{ dateStr }}</div>
        </div>
      </div>
    </header>

    <!-- 漫游控制弹窗 -->
    <RoamingToolbar :visible="activeTool === 'roaming'" @close="activeTool = null" />

    <div v-show="!showGeophysicalVoxelWorkbench && !agentAssembly && !assemblingTaskScene" class="floating-panel"
         :style="{ left: drag.left + 'px', top: drag.top + 'px' }"
         @mousedown="startDrag">
      <div class="drag-header" @mousedown="startDrag">
        <span class="drag-collapse" @click.stop="panelCollapsed = !panelCollapsed">{{ panelCollapsed ? '▸' : '▾' }}</span>
        <span>图层控制</span>
        <span class="drag-handle">✥</span>
      </div>
      <div v-show="!panelCollapsed" class="drag-content">
        <label class="checkbox-item">
          <input type="checkbox" v-model="layerState.showModel" @change="toggle3DModel">
          <span class="custom-check"></span>
          隧道中线
        </label>
        <label class="checkbox-item">
          <input type="checkbox" v-model="layerState.showMap" @change="toggleImagery">
          <span class="custom-check"></span>
          影像底图
        </label>
        <label class="checkbox-item">
          <input type="checkbox" v-model="layerState.showTunnel" @change="toggleTunnelModel">
          <span class="custom-check"></span>
          隧道模型
        </label>
        <div v-show="layerState.showTunnel" class="xray-row">
          <button class="xray-btn" :class="{ active: isXray }" @click="toggleXray">👁 透视</button>
        </div>
        <label class="checkbox-item">
          <input type="checkbox" v-model="layerState.showMileageRuler" @change="toggleMileageRuler">
          <span class="custom-check"></span>
          里程刻度
        </label>

        <div v-show="layerState.showMap" class="terrain-alpha-row">
          <span class="terrain-alpha-label">地形透视</span>
          <input
            class="terrain-alpha-slider"
            type="range" min="0" max="100" step="1"
            :value="Math.round(terrainAlpha * 100)" :disabled="taskTerrainContextActive"
            @input="onTerrainAlphaInput"
          />
          <span class="terrain-alpha-value">{{ taskTerrainContextActive ? '任务范围' : Math.round(terrainAlpha * 100) + '%' }}</span>
        </div>

        </div>
    </div>


    <!-- 自动化处理流程侧边栏 -->
    <ProcessingWorkflowSidebar
      :show="!!processingModelKey"
      :model-key="processingModelKey"
      @back="handleWorkflowBack"
      @process-complete="handleProcessingComplete"
    />

    <!-- 体数据渲染覆盖层（进入模型视图后挂载，始终保持 DOM） -->
    <DTVolume v-show="showVolumeOverlay && !supportComparisonVisible" data-testid="task-volume-overlay" />
    <RockGradeColorBar v-if="(isModelViewMode && currentActiveKey === 'geophysical_grade') || agentVolumeKey === 'geophysical_grade'" />
    <TSPColorBar :demonstration="!!agentVolumeKey" :value-range="agentTspLegend?.range" :unit="agentTspLegend?.unit" :gradient="agentTspLegend?.gradient"
      v-if="(isModelViewMode && (isTSP || ['tsp', 'tsp_hardness', 'tsp_integrity'].includes(currentActiveKey))) || !!agentTspType"
      :active-type="agentTspType || (currentActiveKey === 'tsp' ? tspInitialType : currentActiveKey === 'tsp_hardness' ? 'hardness' : 'integrity')"
    />
    <TEMColorBar v-if="agentTemLegend" :min-value="agentTemLegend.range[0]!" :max-value="agentTemLegend.range[1]!" :unit="agentTemLegend.unit" :note="`源工点资料 · ${agentTemLegend.stretch}显示范围 · 示意重定位；非目标工点实测`" />
    <GeophysicalVoxelWorkbench
      v-if="showGeophysicalVoxelWorkbench"
      embedded
      @close="closeGeophysicalVoxelWorkbench"
    />

    <!-- 不良地质 / 超前预报 功能面板 -->
    <BLDZ v-if="isBLDZ" :value="selectedValue" />
    <DZLD v-if="isRadar" />
    <AHD v-if="isAHD" />
    <DBH v-if="isDBH" />
    <TSP v-if="isTSP" />
    <TEM v-if="isTEM" :initial-type="temInitialType" />



    <!-- 左侧掌子面信息面板（总览模式下显示，场景/模型视图模式下隐藏） -->
    <WorkfaceInfoPanel v-show="!activeScene && !isModelViewMode && !agentAssembly && !assemblingTaskScene" />
    <aside v-if="agentAssembly && !activeScene" v-show="!assemblingTaskScene" ref="taskSceneInfo" class="agent-assembly-info"
      :class="{
        'agent-assembly-info--geology': showTaskDesignReference && agentAssembly.resources.length > 1,
        'agent-assembly-info--blast-review': constructionReviewStage === 'ventilation',
        'agent-assembly-info--hybrid-co': !activeConstructionReview && agentAssembly.resources.length > 1 && agentAssembly.resources.some(resource => resource.id === 'ventilation.co-analysis'),
      }" aria-label="当前任务场景信息">
      <div class="agent-assembly-kicker">任务场景</div>
      <h2>{{ agentAssembly.targetMileage }}</h2>
      <ConstructionReviewPanel v-if="activeConstructionReview" :selection="activeConstructionReview" />
      <template v-else>
      <p v-if="agentAssembly.taskDescription" class="task-purpose" data-testid="task-purpose">{{ agentAssembly.taskDescription }}</p>
      <p>已沿中线定位，并装配以下模型：</p>
      <ul><li v-for="resource in agentAssembly.resources" :key="resource.id">{{ resource.label }}</li></ul>
      <small v-if="agentAssembly.resources.some(resource => resource.id.startsWith('rock.three-bench'))" class="task-source-mode">示意装配 · {{ agentAssembly.targetMileage }} 为展示里程</small>
      <small v-if="taskTerrainContextActive" data-testid="task-terrain-context">任务范围地形已淡化 · 仅展示状态，复位恢复</small>
      <TaskSupportLayers v-if="manualTaskControls" :key="agentAssembly.taskId" :resource-ids="agentAssembly.resources.map(resource => resource.id)" />
      <TaskSupportLayout v-if="manualTaskControls" :key="agentAssembly.taskId" :task-id="agentAssembly.taskId" :resource-ids="agentAssembly.resources.map(resource=>resource.id)" />
      <TaskFlowReview :key="agentAssembly.taskId" :manual-controls="manualTaskControls" />
      <TaskVisualReview :key="agentAssembly.taskId" :manual-controls="manualTaskControls" :resource-labels="Object.fromEntries(agentAssembly.resources.map(resource=>[resource.id,resource.label]))" />
      <div class="task-view-controls" aria-label="任务场景视角">
        <small>最近选择：{{ taskViewLabels[taskCameraSelection] }}</small>
        <div v-if="manualTaskControls" class="task-view-buttons">
          <button v-for="view in availableTaskViews" :key="view" type="button" :data-testid="`task-view-${view}`" :aria-pressed="taskCameraSelection === view" @click="chooseTaskView(view)">{{ taskViewLabels[view] }}</button>
        </div>
        <p v-if="taskViewError" role="alert">{{ taskViewError }}</p>
      </div>
      <div v-if="manualTaskControls && agentAssembly.resources.some(resource => resource.id === 'blast.effect')" class="blast-layer-controls">
        <label><input v-model="blastCloudVisible" type="checkbox" data-testid="blast-cloud-toggle"> 爆后点云</label>
        <label><input v-model="blastHolesVisible" type="checkbox" data-testid="blast-holes-toggle"> 炮孔</label>
      </div>
      <p v-if="agentAssembly.supportRange">支护范围 {{ agentAssembly.supportRange.start }}—{{ agentAssembly.supportRange.end }}<br>
        共 {{ agentAssembly.supportRange.sections }} 个断面：ZZ-Va {{ agentAssembly.supportRange.zzVa }}，Z-PM {{ agentAssembly.supportRange.zPm }}</p>
      <div v-if="agentAssembly.resources.some(resource => ['rock.tsp-hardness', 'rock.tsp-integrity'].includes(resource.id))" class="task-cut-controls">
        <span data-testid="task-cut-status">{{ !taskVolumeCutDisplay.enabled ? '解释体：完整范围' : taskVolumeCutDisplay.preset==='geology-section'?'解释体：纵向参照剖切':'解释体：近端支护观察窗口' }}</span>
        <template v-if="manualTaskControls">
        <button type="button" data-testid="task-cut-geology" :disabled="!taskVolumeCutDisplay.available" @click="chooseTaskCut('geology-section')">保留纵向地质参照</button>
        <button type="button" data-testid="task-cut-structure" :disabled="!taskVolumeCutDisplay.available" @click="chooseTaskCut('structure-window')">显露近端支护</button>
        <small>剖切只改变展示范围，切面不是地质边界；完整范围可作对照。</small>
        <button type="button" data-testid="task-cut-toggle" :disabled="!taskVolumeCutDisplay.available" @click="toggleTaskCut">{{ taskVolumeCutDisplay.enabled ? '恢复完整范围' : '开启展示剖切' }}</button>
        <small>显示裁剪边界不是地质边界。</small>
        <p v-if="taskCutError" role="alert">{{ taskCutError }}</p>
        </template>
      </div>
      <section v-if="agentVolumeDomain" data-testid="task-volume-domain" class="task-cut-controls">
        <span>解释体当前采样范围</span>
        <small>局部X / Y / Z：{{ agentVolumeDomain.dimensionsM.map(v=>v.toFixed(1)+'m').join(' / ') }}</small>
        <small>青色边框仅表示当前渲染采样盒，含无数据区，不是地质界面、测量边界或风险等级。</small>
      </section>
      <small>以实际加载结果为准；示例场景不代表工程质量结论。</small>
      </template>
    </aside>

    <!-- 隧洞围岩左侧阶段目录 -->
    <RockStageDirectory
      v-if="activeScene === 'workface'"
      :show="!!activeScene && !processingModelKey"
      :model-value="rockDirectoryNode"
      @update:model-value="selectRockDirectoryNode"
      @home="handleBackToOverview"
      @worksite="openWorksiteOverview"
      @navigate="navigatePlatformModule"
    />

    <SceneModuleDirectory
      v-if="activeScene === 'support' || activeScene === 'dispatch'"
      :show="!!activeScene"
      :scene-key="activeScene"
      :model-value="sceneModuleSection"
      @update:model-value="sceneModuleSection = $event"
      @home="handleBackToOverview"
      @worksite="openWorksiteOverview"
      @navigate="navigatePlatformModule"
    />

    <aside v-if="showRockWorkspaceShell && rockDirectoryNode === 'research'" class="rock-research-panel" aria-label="其他课题数据">
      <h2>其他课题数据</h2>
      <p>暂无已接入的其他课题数据。</p>
    </aside>

    <SceneDataPanel
      :show="!!activeScene && !isWorkfaceScene && sceneModuleSection === 'monitoring' && !processingModelKey"
      :scene-key="activeScene"
      :is-model-view-mode="isModelViewMode"
      placement="right"
      @select-layer="handleLayerSelect"
    />

    <PredictionCenter
      v-if="isWorkfaceScene && rockDirectoryNode !== 'research' && !showGeophysicalVoxelWorkbench"
      :show="!!activeScene"
      :active-action="currentActiveKey"
      :stage="rockStage"
      @close="handleBackToOverview"
      @action="handlePanelAction"
      @attribute-change="handlePredictionAttributeChange"
      @changes-toggle="handleRockChangesToggle"
      @segment-select="handleRockSegmentSelect"
    />
    <SceneControlPanel
      v-else-if="activeScene && !isWorkfaceScene && sceneModuleSection === 'functions'"
      :show="!!activeScene"
      :scene-key="activeScene"
      :is-model-view-mode="isModelViewMode"
      @close="handleBackToOverview"
      @action="handlePanelAction"
      @select-layer="handleLayerSelect"
    />

    <!-- 隧洞围岩各阶段共用同一尺寸的底部信息栏，内容随阶段与当前模型切换。 -->
    <RockWorkspaceFooter
      v-if="showRockWorkspaceShell && rockDirectoryNode !== 'research'"
      :stage="rockStage"
      :active-key="currentActiveKey"
    />

    <!-- 支护场景 -->
    <Lining v-if="showLining" @close="showLining = false" />

    <!-- 调度场景：可拖放面板 -->
    <DispatchPersonnel v-if="showDispatchPersonnel" @close="showDispatchPersonnel = false" />
    <DispatchEquipment v-if="showDispatchEquipment" @close="showDispatchEquipment = false" />
    <DispatchGantt v-if="showDispatchGantt" @close="showDispatchGantt = false" />

    <Design2DPanel v-if="agentAssembly && showTaskDesignReference"
      :visible="!assemblingTaskScene" :task-primary="agentAssembly.resources.length===1"
      :style="constructionReviewStage === 'reveal' || constructionReviewStage === 'opening-profile' ? reviewDrawingStyle : taskDrawingStyle" />
    <GPRRadargram v-for="resource in (agentAssembly && !activeScene ? agentAssembly.resources.filter(item => item.id.startsWith('rock.gpr-line')) : [])"
      :key="resource.id" :visible="!assemblingTaskScene" :task-dataset="getActiveGprSection(resource.id)" :initial-line="resource.id.endsWith('2') ? 2 : 1"
      :read-only="!manualTaskControls" :initial-x="20" style="top:auto;bottom:64px" />
    <!-- 底部状态与进度栏（仅总览模式显示） -->
    <div v-if="agentAssembly && !activeScene" v-show="!assemblingTaskScene" class="agent-assembly-bottom" aria-label="当前任务场景状态">
      <strong>{{ agentAssembly.targetMileage }}</strong>
      <span>中线定位完成</span>
      <span>已装配 {{ agentAssembly.resources.length }} {{ activeConstructionReview ? '项资源' : '类模型' }}</span>
      <span v-if="agentAssembly.supportRange">支护 {{ agentAssembly.supportRange.start }}—{{ agentAssembly.supportRange.end }} · {{ agentAssembly.supportRange.sections }} 个断面</span>
      <span class="agent-assembly-run">任务 {{ agentAssembly.taskId }}</span>
    </div>
    <div class="bottom-metrics-bar" v-show="!activeScene && !agentAssembly && !assemblingTaskScene">
      <div class="mileage-progress-wrap">
        <span class="mileage-start">YK1+116</span>
        <div class="mileage-track">
          <div class="mileage-filled" :style="{ width: mileageProgress + '%' }"></div>
          <div class="mileage-cursor" :style="{ left: mileageProgress + '%' }" title="示例掌子面 YK4+516">
            <span class="cursor-label">YK4+516</span>
          </div>
        </div>
        <span class="mileage-end">YK9+400</span>
        <button class="workface-locate-btn" @click="flyToWorkFace" title="定位到示例掌子面">📍 示例掌子面</button>
      </div>
      <div class="header-metrics">
        <!-- 系统状态灯 -->
        <div class="sys-status-group">
          <div class="sys-status-item" v-for="s in sysStatus" :key="s.name">
            <span class="sys-dot" :class="s.cls"></span>
            <span class="sys-name">{{ s.name }}</span>
          </div>
        </div>
        <div class="metric-chip">
          <span class="chip-val cyan">{{ overviewMetrics.advance }}<span class="chip-unit">m</span></span>
          <span class="chip-desc">今日进尺</span>
        </div>
        <div class="metric-chip">
          <span class="chip-val orange">{{ overviewMetrics.personnel }}<span class="chip-unit">人</span></span>
          <span class="chip-desc">在岗人数</span>
        </div>
        <div class="metric-chip">
          <span class="chip-val green">{{ overviewMetrics.muck }}<span class="chip-unit">m³</span></span>
          <span class="chip-desc">出渣量</span>
        </div>
      </div>
    </div>

    <!-- AI 智能助手 -->
    <AgentChat
      placement="right"
      :context="{ scene: activeScene || undefined }"
      @scene-open="handleAgentSceneOpen"
      @task-workflow-open="showTaskWorkflow = true"
      @assembly-change="agentAssembly = $event"
      @assembly-progress="assemblingTaskScene = $event"
    />

    <TaskWorkflowPanel :show="showTaskWorkflow" @close="showTaskWorkflow = false" @scene-reset="agentAssembly = null" />

    <!-- 隧道加载动画 -->
    <Transition name="tunnel-loading-fade">
      <div v-if="tunnelLoading && !agentAssembly && !assemblingTaskScene" class="tunnel-loading-overlay">
        <div class="tunnel-loading-spinner"></div>
        <div class="tunnel-loading-text">隧道模型加载中…</div>
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { viewerService } from '@/platform/viewer/ViewerService';
import {planTaskVisualReview,applyTaskVisualReview} from '@/platform/tasks/TaskVisualReview';
import TaskVisualReview from '@/components/task-workflow/TaskVisualReview.vue';
import { taskCameraSelection, resetTaskCameraSelection, availableTaskCameraViews, type TaskView } from '@/platform/tasks/TaskCameraView';
import { taskManualControlsEnabled } from '@/platform/tasks/taskManualControls';
import { executeTool } from '@/ai-agent/ToolRegistry';
import { taskVolumeCutDisplay, setTaskVolumeCut,getTaskVolumeDomain } from '@/platform/tasks/TaskVolumeCut';
import { registerSceneLayerController } from '@/ai-agent/SceneLayerBridge';
import GPRRadargram from '@/components/SceneManagement/DZLDComponents/Modules/GPRRadargram.vue';
import { getActiveGprSection } from '@/modules/rock/gpr-resources';
import Design2DPanel from '@/views/tunnel-module/Design2DPanel.vue';
import { setBlastLayerVisible, blastLayerVisibility } from '@/views/tunnel-module/blast';
import { ref, reactive, computed, nextTick, watch, onMounted, onBeforeUnmount } from 'vue';
import {isTaskCameraHeld,refitTaskViewport} from '@/platform/tasks/TaskViewport';
import TEMColorBar from '@/components/SceneManagement/Colorbars/TEMColorBar.vue';
import {activeReviewRockLayer,getActiveTemLegend,getActiveTspLegend} from '@/modules/rock/resources';
import { useRoute, useRouter } from 'vue-router';
import * as Cesium from 'cesium'; // 引入 Cesium
import { type ScreenSpaceEventHandler, ScreenSpaceEventType } from 'cesium'; // 引入事件处理器
import { createScreenSpaceEventHandler } from '@/platform/input/ScreenSpaceEventRegistry';
import DTGlobe from '@/components/DTGlobe/DTGlobe.vue';
import OverviewHUD from '@/views/Overview/OverviewHUD.vue';
import WorkfaceInfoPanel from '@/views/WorkfaceInfoPanel.vue';
import SceneDataPanel from '@/views/Overview/SceneDataPanel.vue';
import RockStageDirectory from '@/views/Overview/RockStageDirectory.vue';
import SceneModuleDirectory, { type SceneModuleSection } from '@/views/Overview/SceneModuleDirectory.vue';
import SceneControlPanel from '@/views/Overview/SceneControlPanel.vue';
import PredictionCenter from '@/views/Overview/PredictionCenter.vue';
import type { SceneDef } from '@/views/Overview/OverviewHUD.vue';
import Lining from '@/components/SceneManagement/LiningComponents/Lining.vue';
import DispatchPersonnel from '@/components/SceneManagement/DispatchComponents/DispatchPersonnel.vue';
import DispatchEquipment from '@/components/SceneManagement/DispatchComponents/DispatchEquipment.vue';
import DispatchGantt from '@/components/SceneManagement/DispatchComponents/DispatchGantt.vue';
import ProcessingWorkflowSidebar from '@/views/chaobao/ProcessingWorkflowSidebar.vue';
import BLDZ from '@/components/SceneManagement/BLDZComponents/BLDZ.vue';
import DZLD from '@/components/SceneManagement/DZLDComponents/DZLD.vue';
import AHD from '@/components/SceneManagement/AHDComponents/AHD.vue';
import DBH from '@/components/SceneManagement/DBHComponents/DBH.vue';
import TSP from '@/components/SceneManagement/TSPComponents/TSP.vue';
import TEM from '@/components/SceneManagement/TEMComponents/TEM.vue';
import RockGradeColorBar from '@/components/SceneManagement/Colorbars/RockGradeColorBar.vue';
import RockWorkspaceFooter from '@/views/Overview/RockWorkspaceFooter.vue';
import TSPColorBar from '@/components/SceneManagement/Colorbars/TSPColorBar.vue';
import GeophysicalVoxelWorkbench from '@/views/GeophysicalVoxelWorkbench.vue';
import DTVolume from '@/utils/AllPrevious/All/DTVolume.vue';
import Toolbar from '@/components/Toolbar.vue';
import RoamingToolbar from '@/components/RoamingToolbar.vue';
import MileageSearchBar from '@/components/MileageSearchBar.vue';
import TaskWorkflowPanel from '@/components/task-workflow/TaskWorkflowPanel.vue';
import TaskSupportLayers from '@/components/task-workflow/TaskSupportLayers.vue';
import TaskSupportLayout from '@/components/task-workflow/TaskSupportLayout.vue';
import TaskFlowReview from '@/components/task-workflow/TaskFlowReview.vue';
import ConstructionReviewPanel from '@/components/task-workflow/ConstructionReviewPanel.vue';
import { constructionReview, constructionReviews } from '@/platform/tasks/ConstructionReview';
import { focusConstructionReview } from '@/platform/tasks/ConstructionReviewScene';
import {taskTerrainContextActive} from '@/platform/tasks/TaskTerrainContext';
import { DTScopeEngine } from '@/utils/Common/Viewer';
import { loadCenterLine, enableBlackModelMode, restoreEarthMode, enableTerrainTransparency, setTunnelGlbVisible, setTunnelTranslucent, setWindTunnelTranslucent, setCenterLineVisible, loadWindTunnelGlb, removeWindTunnelGlb, setWindTunnelVisible, setDesignRockGradeModelEnabled, flyToDesignRockGradeSegment, prepareTunnelSegmentsAt, clearFocusedTunnelSegment, onTunnelLoadingChange, type DesignRockGradeSegment } from '@/utils/Common/DrawLine';
import { createMileageRuler, getMileageRuler, destroyMileageRuler } from '@/utils/Common/MileageRuler';
import { resourceManager } from '@/platform/resources/ResourceManager';
import { chainageService } from '@/platform/coordinates/ChainageService';
import { registerCommonResources } from '@/platform/resources/common';
import { activateGeoModel, deactivateGeoModel, refreshActiveGeoVolume, loadRockModel, setRockModelVisible, loadJumboModel, setJumboModelVisible, removeJumboModel, mergeModelConfigsFromApi, setGeoModelDifferenceHighlight } from '@/utils/Common/GeoModelController';
import { loadTerrain, unloadTerrain } from '@/utils/Maps/TerrainSource';
import { addTunnelEntities, removeTunnelEntities } from '@/utils/Common/TunnelEntities';
import { removeVectorField } from '@/utils/Common/WindVectorField';
import { removeProceduralWind } from '@/utils/Common/TunnelWindSimulation';
import { AgentChat } from '@/ai-agent';
import { useSceneStore } from '@/stores/sceneStore';
import { useTunnelStore } from '@/stores/tunnelStore';
import { useModelStore } from '@/stores/modelStore';
import { useMonitorStore } from '@/stores/monitorStore';

// ── Stores ──────────────────────────────────────────────
const router = useRouter();
const route = useRoute();
const sceneStore = useSceneStore();
const tunnelStore = useTunnelStore();
registerCommonResources();
const modelStore = useModelStore();

// ── 侧边栏 / 模型视图模式状态 ────────────────────────────
const isModelViewMode = ref(false);
const showGeophysicalVoxelWorkbench = ref(false);
const showTaskWorkflow = ref(false);
const assemblingTaskScene = ref(false);
const taskSceneInfo = ref<HTMLElement>();
const agentAssembly = ref<{ targetMileage: string; taskId: string; taskDescription?:string; resources: Array<{ id: string; label: string }>;
  supportRange?: { start: string; end: string; sections: number; zzVa: number; zPm: number } } | null>(null);
const activeConstructionReview = computed(() => {
  const review = constructionReview.value
  return review && !review.assemblyOnly && review.taskId === agentAssembly.value?.taskId ? review : undefined
});
const constructionReviewStage = computed(() => {
  if (activeScene.value) return undefined
  const review = activeConstructionReview.value
  return review && constructionReviews[review.kind].steps[review.stepIndex]?.key
});
watch([() => activeConstructionReview.value?.taskId, () => activeConstructionReview.value?.stepIndex], ([taskId, stepIndex]) => {
  if (taskId && stepIndex !== undefined && taskSceneInfo.value) taskSceneInfo.value.scrollTop = 0;
}, { flush: 'post' });
const supportComparisonVisible = computed(() => constructionReviewStage.value === 'baseline' || constructionReviewStage.value === 'candidate');
const showTaskDesignReference = computed(() => !activeScene.value && !supportComparisonVisible.value && activeConstructionReview.value?.kind !== 'excavation-space' &&
  !!agentAssembly.value?.resources.some(resource => resource.id === 'blast.design-data'));
const taskDrawingStyle = { left: '20px', top: 'auto', bottom: '64px', width: '280px', maxHeight: '42vh' };
const reviewDrawingStyle = { ...taskDrawingStyle, width: 'var(--review-panel-width)', maxHeight: 'var(--review-drawing-height)' };
watch([agentAssembly, activeConstructionReview],async ([scene, review], [previousScene, previousReview])=>{
  if(!scene)return
  // The new review can publish before the sidebar receives the new assembly ID.
  if (!review && previousReview && scene.taskId === previousScene?.taskId &&
      constructionReview.value?.keepComparisonCamera && constructionReview.value.taskId !== scene.taskId) return
  // The assembly status can publish its new ID one flush before the matching review.
  if (review?.keepComparisonCamera && review.taskId !== previousReview?.taskId) return
  if (scene.taskId === previousScene?.taskId && !review && previousReview &&
      constructionReview.value?.taskId === scene.taskId && constructionReview.value.assemblyOnly) return
  if (scene.taskId === previousScene?.taskId && review && previousReview?.stepIndex === review.stepIndex &&
      previousReview.kind === review.kind && previousReview.workfaceView === review.workfaceView &&
      !!previousReview.supportDetailView === !!review.supportDetailView) return
  await nextTick()
  if(agentAssembly.value?.taskId!==scene.taskId || activeConstructionReview.value!==review)return
  const viewer=viewerService.current
  if(viewer&&!viewer.isDestroyed()&&!isTaskCameraHeld(viewer))try{
    if (review && !activeScene.value) {
      const restoreOverview = previousReview?.taskId === review.taskId && previousReview.supportDetailView && !review.supportDetailView
        ? previousReview.restoreSupportOverview : undefined
      if (review.kind === 'excavation-space') refitTaskViewport(viewer)
      else if (restoreOverview) restoreOverview()
      else focusConstructionReview(viewer, review)
    }
    else refitTaskViewport(viewer)
  }catch(e){taskViewError.value=e instanceof Error?e.message:String(e)}
})
const blastCloudVisible = computed({ get: () => blastLayerVisibility.pointcloud, set: visible => setBlastLayerVisible('pointcloud', visible) });
const taskViewError = ref('');
const taskViewLabels = { auto: '自动取景', station:'站位近景', geographic:'中线与地形', 'support-context':'支护与邻近围岩', overview: '整体布置', face: '掌子面', support: '支护', excavation: '三台阶', 'excavation-interior': '洞内朝掌子面', drill: '水平钻', blast: '爆破断面', fan: '轴流风机' };
// Keep the human-operation research baseline available in development only.
const manualTaskControls = taskManualControlsEnabled();
const availableTaskViews = computed<TaskView[]>(() => {
  const ids = agentAssembly.value?.resources.map(resource => resource.id) ?? [];
  const views = availableTaskCameraViews(ids);
  return views.includes('excavation') ? [...views, 'excavation-interior'] : views;
});
async function chooseTaskView(view: TaskView) {
  try {
    if(view==='support-context'){
      const ids=agentAssembly.value?.resources.map(resource=>resource.id)??[];
      const review=planTaskVisualReview({objective:'spatial-relation',referenceScope:'near-support',focusResourceIds:ids.filter(id=>id.startsWith('support.modeler-')),questions:['支护及邻近围岩是否可辨，哪些全段参照未进入局部视图？'],userRequest:'查看支护与邻近围岩的局部空间关系'});
      await applyTaskVisualReview(review.plan.taskId);taskViewError.value='';return;
    }
    const result = await executeTool('set_task_view', { view });
    let parsed: any;
    try { parsed = JSON.parse(result); } catch { throw new Error(result); }
    if (!parsed.ok) throw new Error(parsed.reason || '当前任务视角不可用');
    taskViewError.value = '';
  } catch (error) { taskViewError.value = error instanceof Error ? error.message : String(error); }
}
const taskCutError = ref('');
function chooseTaskCut(preset:'structure-window'|'geology-section'){try{setTaskVolumeCut(true,preset);taskCutError.value=''}catch(error){taskCutError.value=error instanceof Error?error.message:String(error)}}
function toggleTaskCut() {
  try { setTaskVolumeCut(!taskVolumeCutDisplay.value.enabled); taskCutError.value = ''; }
  catch (error) { taskCutError.value = error instanceof Error ? error.message : String(error); }
}
const blastHolesVisible = computed({ get: () => blastLayerVisibility.holes, set: visible => setBlastLayerVisible('holes', visible) });
watch(agentAssembly, scene => {
  if (!activeConstructionReview.value) resetTaskCameraSelection();
  taskViewError.value = '';
  taskCutError.value = '';
  if (!scene) clearFocusedTunnelSegment();
  setWorksiteVisible(!scene && layerState.showModel);
  setRockModelVisible(!scene && layerState.showRock);
  setJumboModelVisible(!scene);
  setCenterLineVisible(!scene && layerState.showModel);
  const ruler = getMileageRuler();
  if (scene) ruler?.hide(); else if (layerState.showMileageRuler) ruler?.show();
  blastCloudVisible.value = true;
});
watch([agentAssembly, () => activeConstructionReview.value?.kind], ([scene, kind]) => {
  blastHolesVisible.value = !scene?.resources.some(resource => resource.id === 'ventilation.steady-cfd') &&
    kind !== 'blast-handoff' && kind !== 'excavation-space';
});
watch(assemblingTaskScene, async busy => {
  if (busy) return
  await nextTick()
  const viewer = viewerService.current
  if (activeConstructionReview.value?.kind === 'excavation-space' && viewer && !viewer.isDestroyed()) refitTaskViewport(viewer)
})
const activeScene = ref<string | null>(null);
const agentVolumeKey = computed(() => {
  if (activeScene.value) return null;
  const ids = agentAssembly.value?.resources.map(resource => resource.id) ?? [];
  if (ids.includes('rock.reveal-interpretation')) return activeReviewRockLayer.value?.key ?? null;
  if (ids.includes('rock.geophysical-grade')) return 'geophysical_grade';
  if (ids.includes('rock.tsp-hardness')) return 'tsp_hardness';
  if (ids.includes('rock.tsp-integrity')) return 'tsp_integrity';
  if (ids.includes('rock.tsp-vp')) return 'tsp_vp';
  if (ids.includes('rock.tsp-vs')) return 'tsp_vs';
  if (ids.includes('rock.tsp-ratio')) return 'tsp_ratio';
  if (ids.includes('rock.tsp-anomaly')) return 'tsp_anomaly';
  if (ids.includes('rock.tem-resistivity')) return 'tem';
  if (ids.includes('rock.tem-resistivity-absolute')) return 'tem_absolute';
  if (ids.includes('rock.tem-water')) return 'tem_water';
  return null;
});
const showVolumeOverlay = computed(() => isModelViewMode.value || !!agentVolumeKey.value);
const agentVolumeDomain=computed(()=>{void taskVolumeCutDisplay.value;return agentVolumeKey.value?getTaskVolumeDomain():undefined})
const agentTemLegend=computed(()=>!supportComparisonVisible.value&&['tem','tem_absolute'].includes(agentVolumeKey.value??'')?getActiveTemLegend():undefined)
const agentTspType=computed(()=>supportComparisonVisible.value ? undefined : ({tsp_hardness:'hardness',tsp_integrity:'integrity',tsp_vp:'vp',tsp_vs:'vs',tsp_ratio:'ratio',tsp_anomaly:'anomaly'} as Record<string,string>)[agentVolumeKey.value??''])
const agentTspLegend=computed(()=>agentVolumeKey.value?getActiveTspLegend(agentVolumeKey.value):undefined)
watch(showVolumeOverlay, async visible => {
  if (!visible) return;
  await nextTick();
  requestAnimationFrame(() => refreshActiveGeoVolume());
});

// ── 总览/场景模式状态 ─────────────────────────────────────
type RockStage = 'baseline' | 'prediction';
type RockDirectoryNode = 'design' | 'field' | 'research';
const rockDirectoryNode = ref<RockDirectoryNode>('design');
const isWorkfaceScene = computed(() => activeScene.value === 'workface');
const rockStage = computed<RockStage>(() => rockDirectoryNode.value === 'design' ? 'baseline' : 'prediction');
const showRockWorkspaceShell = computed(() => isWorkfaceScene.value && !showGeophysicalVoxelWorkbench.value && !processingModelKey.value);
const showPlatformWorkspaceShell = computed(() => ['support', 'dispatch'].includes(activeScene.value ?? ''));
const showFramedWorkspaceShell = computed(() => showRockWorkspaceShell.value || showPlatformWorkspaceShell.value);
const sceneModuleSection = ref<SceneModuleSection>('functions');

// ── 场景定义（供 OverviewHUD + fly-to 使用） ──────────────
const SCENE_DEFS: Record<string, {
  key: string; name: string; icon: string; color: string;
  status: string; statusCls: string; metricVal: string; metricUnit: string;
  flyTo: { lon: number; lat: number; height: number; heading: number; pitch: number };
}> = {
  workface: {
    key: 'workface', name: '隧洞围岩', icon: '⬡',
    color: '#00e5ff', status: '作业中', statusCls: 'dot-cyan',
    metricVal: 'V级', metricUnit: '围岩',
    flyTo: { lon: 94.905078, lat: 29.532676, height: 2978.7, heading: 30.49, pitch: -21.33 },
  },
  blast: {
    key: 'blast', name: '开挖爆破', icon: '💥',
    color: '#ff6b35', status: '待命', statusCls: 'dot-orange',
    metricVal: '22:00', metricUnit: '计划',
    flyTo: { lon: 101.7360, lat: 30.0545, height: 3900, heading: 200, pitch: -15 },
  },
  support: {
    key: 'support', name: '围岩支护', icon: '◈',
    color: '#aa88ff', status: '正常', statusCls: 'dot-purple',
    metricVal: '8.2', metricUnit: 'mm',
    flyTo: { lon: 94.894196, lat: 29.532596, height: 2951.3, heading: 39.30, pitch: -10.91 },
  },
  vent: {
    key: 'vent', name: '通风除尘', icon: '≋',
    color: '#44ff88', status: '运行', statusCls: 'dot-green',
    metricVal: '3.2', metricUnit: 'm/s',
    flyTo: { lon: 94.914943, lat: 29.528810, height: 3000.4, heading: 70.61, pitch: -9.83 },
  },
  dispatch: {
    key: 'dispatch', name: '装备调度', icon: '◎',
    color: '#ffaa00', status: '运行', statusCls: 'dot-yellow',
    metricVal: '28', metricUnit: '人在岗',
    flyTo: { lon: 101.8200, lat: 30.0200, height: 3650, heading: 100, pitch: -25 },
  },
};
const SCENE_DEFS_LIST = computed((): SceneDef[] => Object.values(SCENE_DEFS));

// 总览模式相机视角（透视隧道整体）
const OVERVIEW_MODE_VIEW = {
  destination: Cesium.Cartesian3.fromDegrees(94.892033, 29.530969, 3066.1),
  orientation: {
    heading: Cesium.Math.toRadians(47.39),
    pitch:   Cesium.Math.toRadians(-21.34),
    roll:    0,
  },
};

// ── Header：里程进度 & 系统状态灯 ─────────────────────────
// 真实中线 YK1+116～YK9+400；当前演示掌子面 YK4+516。
const mileageProgress = ((4516 - 1116) / (9400 - 1116) * 100).toFixed(1);

const sysStatus = [
  { name: '围岩', cls: 'dot-yellow' },
  { name: '通风', cls: 'dot-green' },
  { name: '调度', cls: 'dot-green' },
];

const overviewMetrics = reactive({ advance: '--', personnel: '--', muck: '--' });

// ── 工具栏状态 ─────────────────────────────────────────
const activeTool = ref<string | null>(null);
const showMileageSearch = ref(false);
const mileageSearchEnabled = computed(() => !['blast', 'vent', 'dispatch'].includes(activeScene.value ?? ''));

function handleToggleTool(tool: string) {
  activeTool.value = activeTool.value === tool ? null : tool;
}

function handleToolAction(action: string) {
  if (action === 'copy-view') {
    copyCurrentView();
  } else if (action === 'fullscreen') {
    const el = document.documentElement;
    if (document.fullscreenElement) {
      document.exitFullscreen();
    } else {
      el.requestFullscreen();
    }
  } else if (action === 'screenshot') {
    const viewer = getViewer();
    if (viewer) {
      const canvas = viewer.scene.canvas;
      const link = document.createElement('a');
      link.download = `screenshot-${Date.now()}.png`;
      link.href = canvas.toDataURL('image/png');
      link.click();
    }
  }
}

// ── 支护 / 通风 / 调度场景状态 ────────────────────────────
const showLining            = ref(false);
const showDispatchPersonnel  = ref(false);
const showDispatchEquipment  = ref(false);
const showDispatchGantt      = ref(false);
const processingModelKey = ref<string | null>(null);

// ── 工点数据 ─────────────────────────────────────────────
type Worksite = {
  id: string; name: string; mileage: string; lon: number; lat: number; height: number;
  rockLevel: string; area: string; method: string; hardness: string; riskLevel: string;
};

// 从 tunnelStore 动态获取工点列表，API 不可用时使用本地默认值
const worksiteList = computed<Worksite[]>(() => {
  const store = useTunnelStore();
  const positioned = store.worksites.flatMap(w => {
    const match = chainageService.nearestPosition(w.lon, w.lat);
    // 旧数据库还可能包含另一工程坐标，不能强行标成当前 YK 工点。
    if (match.distance > 200) return [];
    return [{
      id: w.id,
      name: w.name,
      mileage: chainageService.format(chainageService.datasetReference.origin + match.offset),
      lon: w.lon,
      lat: w.lat,
      height: w.height,
      rockLevel: w.rock_classification + '级',
      area: w.cross_section_area_m2 ? w.cross_section_area_m2 + ' m²' : '--',
      method: w.excavation_method === 'drill_blast' ? '钻爆法' : w.excavation_method === 'bench_method' ? '台阶法' : w.excavation_method === 'full_face' ? '全断面法' : w.excavation_method,
      hardness: '--',
      riskLevel: w.risk_level === 'high' ? '高风险' : w.risk_level === 'medium' ? '中风险' : w.risk_level === 'low' ? '低风险' : w.risk_level,
    }];
  });
  if (positioned.length) return positioned;
  // fallback
  return [
    { id: 'worksite_a', name: '工点A', mileage: 'YK2+218', lon: 94.905619, lat: 29.533374, height: 2945.5, rockLevel: 'IV级', area: '76.5 m²', method: '台阶法', hardness: '较硬岩', riskLevel: '中风险' },
    { id: 'worksite_b', name: '工点B', mileage: 'YK6+118', lon: 94.938499, lat: 29.513774, height: 2965.0, rockLevel: 'V级', area: '82.3 m²', method: '全断面法', hardness: '软岩', riskLevel: '高风险' },
  ];
});

// ── 工点交互状态 ─────────────────────────────────────────
const selectedWorksite = ref<Worksite | null>(null);
let worksiteClickHandler: ScreenSpaceEventHandler | null = null;
// --- 时间日期逻辑 ---
const timeStr = ref('');
const dateStr = ref('');
let timer: any = null;
let sceneDisposed = false;
let sceneInitTimer: ReturnType<typeof setTimeout> | undefined;
let initialSceneTimer: ReturnType<typeof setTimeout> | undefined;

const updateTime = () => {
  const now = new Date();
  timeStr.value = now.toLocaleTimeString('zh-CN', { hour12: false }); 
  dateStr.value = now.toLocaleDateString('zh-CN');
};

// --- 菜单配置 ---
const groups = reactive({ badGeo: true, forecast: true });
const currentActiveKey = ref('');

// --- 不良地质 / 超前预报 面板状态 ---
const isBLDZ = ref(false);
const selectedValue = ref('');
const isRadar = ref(false);
const isAHD = ref(false);
const isDBH = ref(false);
const isTSP = ref(false);
const tspInitialType = ref<'vp' | 'vs' | 'hardness' | 'ratio' | 'anomaly' | 'integrity'>('vs');
const isTEM = ref(false);
const temInitialType = ref<'resistivity' | 'water' | 'isosurface'>('resistivity');

// key → 中文名 映射
const keyNameMap: Record<string, string> = {
  weak_rock: '软弱围岩',
  high_stress: '高地应力',
  water_zone: '富水带',
  fracture_zone: '破碎带',
  face_sketch: '掌子面素描',
  gpr: '地质雷达',
  horiz_drill: '超前水平钻',
  deep_hole: '加深炮孔',
  tsp: 'TSP反演',
  tem: '瞬变电磁',
  geophysical_grade: '综合围岩分级模型',
  tsp_hardness: 'TSP坚硬程度模型',
  tsp_integrity: 'TSP完整程度模型',
  jumbo_rig: '凿岩台车',
};

// --- 辅助函数：安全获取 Viewer 实例 ---
const getViewer = (): any => {
  if (viewerService.current) return viewerService.current;
  if ((window as any).viewer) return (window as any).viewer;
  if (DTScopeEngine && (DTScopeEngine as any).viewer) return (DTScopeEngine as any).viewer;
  return null;
};

// ── 添加工点实体 ─────────────────────────────────────────
const worksiteEntityIds = new Set<string>();
const addWorksiteEntities = (viewer: any) => {
  const currentIds = new Set(worksiteList.value.map(site => site.id));
  for (const id of worksiteEntityIds) if (!currentIds.has(id)) { viewer.entities.removeById(id); worksiteEntityIds.delete(id); }
  worksiteList.value.forEach(site => {
    worksiteEntityIds.add(site.id);
    const existing = viewer.entities.getById(site.id);
    if (existing) {
      existing.show = !agentAssembly.value && layerState.showModel;
      return;
    }
    viewer.entities.add({
      id: site.id,
      show: !agentAssembly.value && layerState.showModel,
      name: site.name,
      position: Cesium.Cartesian3.fromDegrees(site.lon, site.lat, site.height),
      point: {
        pixelSize: 16,
        color: Cesium.Color.fromCssColorString('#ff9900'),
        outlineColor: Cesium.Color.WHITE,
        outlineWidth: 2,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
      label: {
        text: site.name,
        font: 'bold 14px Microsoft YaHei',
        fillColor: Cesium.Color.fromCssColorString('#ffdd88'),
        outlineColor: Cesium.Color.BLACK,
        outlineWidth: 2,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        pixelOffset: new Cesium.Cartesian2(0, -24),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
    });
  });
};

const removeWorksiteEntities = (viewer: any) => {
  for (const id of worksiteEntityIds) viewer.entities.removeById(id);
  worksiteEntityIds.clear();
};

// ── 工点显隐控制 ─────────────────────────────────────────
const setWorksiteVisible = (show: boolean) => {
  const viewer = getViewer();
  if (!viewer) return;
  worksiteEntityIds.forEach(id => {
    const entity = viewer.entities.getById(id);
    if (entity) entity.show = show && !agentAssembly.value;
  });
};

// ── 注册工点点击事件 ──────────────────────────────────────
const setupWorksiteClickHandler = (viewer: any) => {
  worksiteClickHandler = createScreenSpaceEventHandler('main.worksite-pick', viewer.canvas);
  worksiteClickHandler.setInputAction((click: any) => {
    const picked = viewer.scene.pick(click.position);
    if (Cesium.defined(picked) && picked.id) {
      const entityId = picked.id.id;
      const site = worksiteList.value.find(s => s.id === entityId);
      if (site) {
        router.push('/blast-twin');
      }
    }
  }, ScreenSpaceEventType.LEFT_CLICK);
};

// ── 相机视角常量 ──────────────────────────────────────────

const INITIAL_VIEW = {
  destination: Cesium.Cartesian3.fromDegrees(101.660451, 30.096231, 4909.6),
  orientation: {
    heading: Cesium.Math.toRadians(104.36),
    pitch:   Cesium.Math.toRadians(-11.49),
    roll:    0,
  },
};

// 线路总览视角：俯视整条中线
const OVERVIEW_VIEW = {
  destination: Cesium.Cartesian3.fromDegrees(94.868546, 29.460784, 10402.4),
  orientation: {
    heading: Cesium.Math.toRadians(38.99),
    pitch:   Cesium.Math.toRadians(-36.85),
    roll:    0,
  },
};

// ── 跳转线路总览 ──────────────────────────────────────────
const flyToOverview = () => {
  activeScene.value = null;
  const viewer = getViewer();
  if (!viewer) return;
  viewer.scene.camera.flyTo({ ...OVERVIEW_VIEW, duration: 2 });
};

// 共享目录“工点概览”：完成场景清理后定位整条线路。
const openWorksiteOverview = () => {
  handleBackToOverview();
  requestAnimationFrame(() => flyToOverview());
};

// ── 定位到进度条上的示例掌子面 YK4+516 ────────────────────
const flyToWorkFace = () => {
  activeScene.value = null;
  const viewer = getViewer();
  if (!viewer) return;
  const target = chainageService.positionAt(4516);
  if (!target) return;
  prepareTunnelSegmentsAt(target.longitude, target.latitude, target.height, viewer);
  viewer.scene.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(target.longitude, target.latitude, target.height + 300),
    orientation: {
      heading: 0,
      pitch: Cesium.Math.toRadians(-75),
      roll: 0,
    },
    duration: 2,
  });
};

// ── 隧道加载动画状态 ──────────────────────────────────────
const tunnelLoading = ref(false);
onTunnelLoadingChange((loading) => { tunnelLoading.value = loading; });

// --- 悬浮拖拽逻辑与图层状态 ---
const drag = reactive({ left: window.innerWidth - 550, top: 100, isDragging: false, startX: 0, startY: 0 });
const panelCollapsed = ref(false);
const layerState = reactive({ showModel: true, showMap: true, showTunnel: true, showRock: true, showWindTunnel: true, showMileageRuler: true });

// ── 核心逻辑：初始化场景数据 ─────────────────────────────
const initSceneData = () => {
  let retryCount = 0;
  const runSceneInitStep = (label: string, action: () => void) => {
    try {
      action();
    } catch (error) {
      console.error(`[SceneInit] ${label} 初始化失败:`, error);
    }
  };

  const tryLoad = () => {
    if (sceneDisposed) return;
    const viewer = getViewer();

    if (!viewer) {
      if (retryCount < 20) {
        retryCount++;
        setTimeout(tryLoad, 100);
      } else {
        console.warn("⚠️ 等待 Viewer 初始化超时，中线可能未加载");
      }
      return;
    }

    console.log("✅ 地图引擎已就绪，加载中线与工点...");

    // skipZoom=true：跳过内部 zoomTo，避免其异步飞行覆盖初始视角
    runSceneInitStep('centerline', () => loadCenterLine(undefined, true, true));
    void resourceManager.load(['common.tunnel'], { viewer })
      .catch((e) => console.warn('⚠️ 隧道模型加载失败，跳过：', e));

    // 初始化里程刻度尺（默认显示，通过图层面板开关控制）
    try {
      const ruler = createMileageRuler(viewer);
      if (layerState.showMileageRuler) ruler.show(); else ruler.hide();
    } catch (e) {
      console.warn('⚠️ 里程刻度尺初始化失败：', e);
    }

    // 默认进入总览视角
    runSceneInitStep('camera', () => viewer.camera.setView(OVERVIEW_MODE_VIEW));

    // 加载隧道动态实体（车辆、人员、热点标记）
    runSceneInitStep('tunnel-entities', () => {
      addTunnelEntities((hotspotKey: string) => {
        handleSelectScene(hotspotKey);
      });
    });

    // 影像默认勾选：loadCenterLine 会调 enableBlackModelMode，在其之后恢复地球
    if (layerState.showMap) {
      runSceneInitStep('earth-mode', () => restoreEarthMode(viewer));
      runSceneInitStep('terrain', () => loadTerrain(viewer));
      runSceneInitStep('imagery', () => {
        if (viewer.imageryLayers.length > 0) viewer.imageryLayers.get(0).show = true;
      });
      runSceneInitStep('terrain-transparency', () => enableTerrainTransparency(viewer));
    }

    if (layerState.showRock) runSceneInitStep('rock-model', () => loadRockModel(viewer));

    // 台车常开，加载到主页面施工面
    runSceneInitStep('jumbo-model', () => loadJumboModel(viewer));

    runSceneInitStep('worksite-entities', () => addWorksiteEntities(viewer));
    runSceneInitStep('worksite-handler', () => setupWorksiteClickHandler(viewer));

    // 从后端加载场景、隧道、模型配置数据
    sceneStore.fetchScenes();
    tunnelStore.fetchTunnels().then(() => {
      if (tunnelStore.currentTunnelId) {
        modelStore.fetchModels(tunnelStore.currentTunnelId).then(() => {
          mergeModelConfigsFromApi(modelStore.models);
        });
        tunnelStore.fetchWorksites(tunnelStore.currentTunnelId);
      }
    });

  };

  tryLoad();
};

// --- 交互：点击左侧按钮 ---
const handleLayerSelect = (item: any) => {
  isModelViewMode.value = true;
  currentActiveKey.value = item.key;
  if (item.key === 'tsp') tspInitialType.value = ['vp', 'hardness', 'ratio', 'anomaly', 'integrity'].includes(item.subType) ? item.subType : 'vs';
  if (item.key === 'tem') temInitialType.value = item.subType === 'water' || item.subType === 'isosurface' ? item.subType : 'resistivity';
  const name = keyNameMap[item.key] ?? item.name;

  // 重置所有面板
  isBLDZ.value = false;
  isRadar.value = false;
  isAHD.value = false;
  isDBH.value = false;
  isTSP.value = false;
  isTEM.value = false;
  selectedValue.value = '';

  // 加载对应地质模型（体数据 / GLB 统一由 GeoModelController 处理）
  const VOLUME_KEYS = ['weak_rock', 'water_zone', 'fracture_zone', 'tsp', 'tem', 'geophysical_grade', 'tsp_hardness', 'tsp_integrity', 'face_sketch', 'horiz_drill', 'gpr', 'jumbo_rig'];
  if (VOLUME_KEYS.includes(item.key)) {
    activateGeoModel(item.key, undefined, item.subType);
  } else {
    // 切换到非体数据界面时清理体数据模型，防止 WebGL canvas 残留
    deactivateGeoModel();
  }

  if (name === '掌子面素描') {
    // 新版掌子面照片与素描由 GeoModelController 和右侧预测中心直接展示。
  } else if (name === '地质雷达') {
    isRadar.value = true;
  } else if (name === '超前水平钻') {
    isAHD.value = true;
  } else if (name === '加深炮孔') {
    isDBH.value = true;
  } else if (name === 'TSP反演') {
    isTSP.value = true;
  } else if (name === '瞬变电磁') {
    isTEM.value = true;
  } else if (item.key === 'geophysical_grade') {
    // 融合分级体素直接叠加在主场景，右侧保留属性维度控制。
  } else {
    // 不良地质类型：软弱围岩、高地应力、富水带、破碎带
    isBLDZ.value = true;
    selectedValue.value = name;
  }
};

const handlePanelAction = (action: { key: string; subType?: 'vp' | 'vs' | 'hardness' | 'ratio' | 'anomaly' | 'integrity' | 'resistivity' | 'water' | 'isosurface' }, type: 'view' | 'process' = 'view') => {
  const isWorkflowAction = activeScene.value === 'workface';

  if (action.key === 'geophysical_voxel') {
    deactivateGeoModel();
    isModelViewMode.value = false;
    currentActiveKey.value = action.key;
    showGeophysicalVoxelWorkbench.value = true;
    return;
  }

  // 支护场景的"钢架试验"按钮 → 跳转参数化试验子模块
  if (activeScene.value === 'support' && action.key === 'experiment') {
    router.push('/support-modeler');
    return;
  }

  // 支护场景的"属性面板"按钮 → 切换可拖放支护参数面板
  if (activeScene.value === 'support' && action.key === 'monitor') {
    showLining.value = !showLining.value;
    return;
  }

  // 调度场景的各按钮 → 切换对应可拖放面板
  if (activeScene.value === 'dispatch') {
    if (action.key === 'track')  { showDispatchPersonnel.value = !showDispatchPersonnel.value; return; }
    if (action.key === 'equip')  { showDispatchEquipment.value = !showDispatchEquipment.value; return; }
    if (action.key === 'gantt')  { showDispatchGantt.value = !showDispatchGantt.value; return; }
  }

  if (isWorkflowAction && type === 'process') {
    // 点击了 '🛠️' 按钮，打开工作流侧边栏
    // 如果有其他模型视图开着，先关掉
    isModelViewMode.value = false;
    deactivateGeoModel();
    isBLDZ.value = false; isRadar.value = false; isAHD.value = false; isDBH.value = false; isTSP.value = false; isTEM.value = false;

    // 打开工作流侧边栏
    processingModelKey.value = action.key;
  } else {
    // 对于所有 'view' 点击 (按钮主体), 或者非 workface 场景的点击
    handleLayerSelect({ key: action.key, name: keyNameMap[action.key] || '', subType: action.subType });
  }
};

const closeGeophysicalVoxelWorkbench = () => {
  showGeophysicalVoxelWorkbench.value = false;
  if (currentActiveKey.value === 'geophysical_voxel') currentActiveKey.value = '';
};

const handleRockStageChange = async (stage: RockStage) => {
  const viewer = getViewer();
  if (!viewer) return;
  layerState.showTunnel = true;
  setTunnelGlbVisible(true);
  try {
    setGeoModelDifferenceHighlight(false);
    deactivateGeoModel();
    currentActiveKey.value = '';
    // 设计基准全量着色，其他资料按距离加载隧道。
    await setDesignRockGradeModelEnabled(stage === 'baseline' || resourceManager.getState('rock.design-grade').references > 0, viewer);
  } catch (error) {
    console.error('[围岩分级] 模型阶段切换失败:', error);
  }
};

const selectRockDirectoryNode = (node: RockDirectoryNode) => {
  showGeophysicalVoxelWorkbench.value = false;
  if (rockDirectoryNode.value === node) return;
  rockDirectoryNode.value = node;
  void handleRockStageChange(rockStage.value);
};

const handleRockChangesToggle = (show: boolean) => {
  setGeoModelDifferenceHighlight(show);
};

const handlePredictionAttributeChange = (attribute: 'grade' | 'integrity' | 'hardness' | 'groundwater' | 'stress') => {
  const attributeModelKeys = ['geophysical_grade', 'tsp_integrity', 'tsp_hardness'];
  const requestedKey = attribute === 'grade'
    ? 'geophysical_grade'
    : attribute === 'integrity'
      ? 'tsp_integrity'
      : attribute === 'hardness'
        ? 'tsp_hardness'
        : '';
  if (attributeModelKeys.includes(currentActiveKey.value) && currentActiveKey.value !== requestedKey) {
    deactivateGeoModel();
    currentActiveKey.value = '';
  }
};

const handleRockSegmentSelect = async (segment: DesignRockGradeSegment) => {
  const viewer = getViewer();
  if (!viewer) return;
  layerState.showTunnel = true;
  setTunnelGlbVisible(true);
  try {
    await flyToDesignRockGradeSegment(segment.modelIndex, viewer);
  } catch (error) {
    console.error('[围岩分级] 里程区段跳转失败:', error);
  }
};

const handleProcessingComplete = () => {
  console.log(`自动化处理完成，准备展示结果...`);

  const completedModelKey = processingModelKey.value;
  if (!completedModelKey) {
    console.error("处理完成，但找不到对应的模型key。");
    return;
  }

  // 关闭处理侧边栏
  processingModelKey.value = null;

  // 调用现有的模型查看逻辑
  // 这会切换到模型视图，并调用 activateGeoModel(completedModelKey)
  handleLayerSelect({ key: completedModelKey, name: keyNameMap[completedModelKey] || '' });

  console.log(`✅ 已触发 '${keyNameMap[completedModelKey]}' 模型的显示。`);
};

const handleWorkflowBack = () => {
  processingModelKey.value = null;
};

// ── 地形透明度滑条 ─────────────────────────────────────────
const terrainAlpha = ref(0.9);

const onTerrainAlphaInput = (e: Event) => {
  const val = Number((e.target as HTMLInputElement).value) / 100;
  terrainAlpha.value = val;
  const viewer = getViewer();
  if (!viewer) return;
  if(taskTerrainContextActive.value)return;
  const globe = viewer.scene.globe;
  if (!globe.translucency.enabled) return;
  globe.translucency.frontFaceAlphaByDistance.nearValue = val;
  globe.translucency.frontFaceAlphaByDistance.farValue = val;
  viewer.scene.requestRender();
};

const startDrag = (e: MouseEvent) => {
  drag.isDragging = true;
  drag.startX = e.clientX - drag.left;
  drag.startY = e.clientY - drag.top;
  document.addEventListener('mousemove', onDrag);
  document.addEventListener('mouseup', stopDrag);
};
const onDrag = (e: MouseEvent) => {
  if (!drag.isDragging) return;
  drag.left = e.clientX - drag.startX;
  drag.top = e.clientY - drag.startY;
};
const stopDrag = () => {
  drag.isDragging = false;
  document.removeEventListener('mousemove', onDrag);
  document.removeEventListener('mouseup', stopDrag);
};
const toggle3DModel = () => {
  setCenterLineVisible(layerState.showModel);
  setWorksiteVisible(layerState.showModel);
  getViewer()?.scene.requestRender();
};
const toggleTunnelModel = () => {
  setTunnelGlbVisible(layerState.showTunnel);
  getViewer()?.scene.requestRender();
};
// ── 隧道透视状态 ──────────────────────────────────────
const isXray = ref(false);

function toggleXray() {
  isXray.value = !isXray.value;
  setTunnelTranslucent(isXray.value);
  getViewer()?.scene.requestRender();
}
const toggleRockModel = () => {
  if (layerState.showRock) {
    loadRockModel(getViewer());
  }
  setRockModelVisible(!agentAssembly.value && layerState.showRock);
  getViewer()?.scene.requestRender();
};

const toggleWindTunnelModel = () => {
  setWindTunnelVisible(layerState.showWindTunnel);
  getViewer()?.scene.requestRender();
};

// ── 通风透视状态 ──────────────────────────────────────
const isWindXray = ref(false);

function toggleWindXray() {
  isWindXray.value = !isWindXray.value;
  setWindTunnelTranslucent(isWindXray.value);
  getViewer()?.scene.requestRender();
}

const toggleImagery = () => {
  const v = getViewer();
  if (!v) return;
  // 在模型视图模式下只切换影像图层，不恢复/切换黑底
  if (!isModelViewMode.value) {
    if (layerState.showMap) {
      restoreEarthMode(v);
    } else {
      enableBlackModelMode(v);
      // 保留地形高程，确保缩放/旋转手感与有底图时一致
    }
  }
  if (v.imageryLayers.length > 0) {
    v.imageryLayers.get(0).show = layerState.showMap;
  }
  v.scene.requestRender();
};

const toggleMileageRuler = () => {
  const ruler = getMileageRuler();
  if (!ruler) return;
  if (layerState.showMileageRuler) {
    ruler.show();
  } else {
    ruler.hide();
  }
};

/** 复制当前相机视角到剪贴板 */
const copyCurrentView = () => {
  const viewer = getViewer();
  if (!viewer) return;
  const cam = viewer.scene.camera;
  const pos = cam.positionCartographic;
  console.log(
    `📷 当前视角:\ndestination: Cesium.Cartesian3.fromDegrees(${Cesium.Math.toDegrees(pos.longitude).toFixed(6)}, ${Cesium.Math.toDegrees(pos.latitude).toFixed(6)}, ${pos.height.toFixed(1)}),\norientation: {\n  heading: Cesium.Math.toRadians(${Cesium.Math.toDegrees(cam.heading).toFixed(2)}),\n  pitch:   Cesium.Math.toRadians(${Cesium.Math.toDegrees(cam.pitch).toFixed(2)}),\n  roll:    0,\n},`
  );
};

// ── AI Agent 场景跳转处理 ───────────────────────────────
const handleAgentSceneOpen = (scene: string) => {
  if (scene === 'blast') {
    router.push('/blast-twin')
    return
  }
  if (scene === 'support') {
    router.push('/support-modeler')
    return
  }
  if (scene === 'vent') {
    router.push('/ventilation-twin')
    return
  }
  // 其他场景：在主 Viewer 上激活
  if (SCENE_DEFS[scene]) {
    handleSelectScene(scene)
  }
}

// ── 选择场景：相机飞向近景 + 打开双侧面板 ───────────────
const handleSelectScene = (key: string) => {
  const def = SCENE_DEFS[key];
  if (!def) return;
  if (['blast', 'vent', 'dispatch'].includes(key)) showMileageSearch.value = false;
  const viewer = getViewer();
  if (!viewer) return;
  
  // 开挖爆破：跳转孪生子模块
  if (key === 'blast') {
    router.push('/blast-twin');
    return;
  }

  if (key === 'support') {
    router.push('/support-modeler');
    return;
  }

  // 通风除尘：进入独立 Cesium 数字孪生模块
  if (key === 'vent') {
    router.push('/ventilation-twin');
    return;
  }

  activeScene.value = key;
  sceneModuleSection.value = 'functions';

  // 隧洞围岩采用左侧阶段目录 + 右侧双信息面板，避免可拖动图层窗遮挡右侧内容。
  if (key === 'workface') {
    drag.left = 244;
    drag.top = 80;
    panelCollapsed.value = false;

    // 路由返回或场景重建后，确保里程刻度绑定当前 Viewer 并恢复原显示状态。
    const ruler = createMileageRuler(viewer);
    if (layerState.showMileageRuler) ruler.show(); else ruler.hide();
  }

  // 其他场景继续复用主 Viewer
  removeWindTunnelGlb(viewer);
  removeVectorField(viewer);
  removeProceduralWind(viewer);
  layerState.showModel = true;
  setCenterLineVisible(true);
  setWorksiteVisible(true);
  setTunnelGlbVisible(layerState.showTunnel);
  setWindTunnelTranslucent(false);

  setDesignRockGradeModelEnabled((key === 'workface' && rockStage.value === 'baseline') || resourceManager.getState('rock.design-grade').references > 0, viewer).catch((error) => {
    console.error('[围岩分级] 设计基准模型加载失败:', error);
  });

  // 关闭所有场景浮层
  showLining.value = false;
  showDispatchPersonnel.value = false;
  showDispatchEquipment.value = false;
  showDispatchGantt.value = false;

  // 飞行过程中预加载目标段
  prepareTunnelSegmentsAt(def.flyTo.lon, def.flyTo.lat, def.flyTo.height, viewer);

  viewer.scene.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(def.flyTo.lon, def.flyTo.lat, def.flyTo.height),
    orientation: {
      heading: Cesium.Math.toRadians(def.flyTo.heading),
      pitch:   Cesium.Math.toRadians(def.flyTo.pitch),
      roll:    0,
    },
    duration: 2.2,
    easingFunction: Cesium.EasingFunction.QUINTIC_OUT,
  });
};

const navigatePlatformModule = (key: string) => {
  if (key === activeScene.value) return;
  handleSelectScene(key);
};

// ── 返回总览：关闭面板 + 相机飞回总览视角 ───────────────
const handleBackToOverview = () => {
  activeScene.value = null;
  showGeophysicalVoxelWorkbench.value = false;

  // 关闭所有场景浮层
  showLining.value = false;
  showDispatchPersonnel.value = false;
  showDispatchEquipment.value = false;
  showDispatchGantt.value = false;

  const viewer = getViewer();
  if (!viewer) return;
  if (resourceManager.getState('rock.design-grade').references === 0) {
    void setDesignRockGradeModelEnabled(false, viewer);
  }

  // 如果是从模型视图返回，需要清理状态
  if (isModelViewMode.value) {
    isModelViewMode.value = false;
    currentActiveKey.value = '';
    isBLDZ.value = false;
    isRadar.value = false;
    isAHD.value = false;
    isDBH.value = false;
    isTSP.value = false;
    isTEM.value = false;
    isXray.value = false;
    isWindXray.value = false;
    setTunnelTranslucent(false);
    setWindTunnelTranslucent(false);
    deactivateGeoModel(viewer);

    // 如果是从工作流侧边栏返回，也要重置
    if (processingModelKey.value) {
      processingModelKey.value = null;
    }
  }

  // 结构树组件按自身租约释放构件；不直接销毁仍被任务引用的资源。

  // 清理风场隧道模型，恢复隧道模型
  removeWindTunnelGlb(viewer);
  removeVectorField(viewer);
  removeProceduralWind(viewer);
  setTunnelGlbVisible(layerState.showTunnel);
  setWindTunnelTranslucent(false);
  layerState.showModel = true;
  setCenterLineVisible(true);
  setWorksiteVisible(true);

  // 恢复地球模式
  restoreEarthMode(viewer);
  if (layerState.showMap) {
    loadTerrain(viewer);
    if (viewer.imageryLayers.length > 0) viewer.imageryLayers.get(0).show = true;
    enableTerrainTransparency(viewer);
  }

  viewer.scene.camera.flyTo({
    ...OVERVIEW_MODE_VIEW,
    duration: 2.0,
    easingFunction: Cesium.EasingFunction.QUINTIC_OUT,
    complete: () => {
      // 确保在总览模式下，图层可见性与勾选框一致
      setCenterLineVisible(layerState.showModel);
      setTunnelGlbVisible(layerState.showTunnel);
      setRockModelVisible(!agentAssembly.value && layerState.showRock);
      setWorksiteVisible(layerState.showModel);
    }
  });
};

async function loadApiData() {
  try {
    const sceneStore = useSceneStore();
    const tunnelStore = useTunnelStore();
    const modelStore = useModelStore();
    const monitorStore = useMonitorStore();
    await Promise.all([sceneStore.fetchScenes(), tunnelStore.fetchTunnels()]);
    if (tunnelStore.currentTunnelId) {
      await Promise.all([
        modelStore.fetchModels(tunnelStore.currentTunnelId),
        tunnelStore.fetchWorksites(tunnelStore.currentTunnelId),
        monitorStore.fetchOverviewMetrics(),
      ]);
      if (modelStore.models.length) {
        mergeModelConfigsFromApi(modelStore.models);
      }
      const vals = monitorStore.latestByMetricKey;
      overviewMetrics.advance = vals['daily_advance']?.toString() || '--';
      overviewMetrics.muck = vals['muck_volume']?.toString() || '--';
      overviewMetrics.personnel = vals['personnel_count']?.toString() || '--';
      console.log('[API] 数据加载完成');
    }
  } catch (e) {
    console.warn('[API] 后端不可用，使用本地硬编码数据:', (e as Error).message);
  }
}

const releaseAgentLayerControl = registerSceneLayerController(async (layer, visible) => {
  const viewer = getViewer();
  if (!viewer || viewer.isDestroyed()) throw new Error('主场景尚未就绪');
  if (activeScene.value) throw new Error('请先返回主场景再调整公共图层');
  if (agentAssembly.value && visible && (layer === 'rock' || layer === 'centerline')) {
    throw new Error('任务展示期间背景围岩和中线由场景管理，请先复位任务再显示');
  }
  if (layer === 'rock') {
    if (visible) throw new Error('背景围岩显示尚不支持智能体控制，请使用页面模型入口');
    layerState.showRock = false; setRockModelVisible(false);
  } else if (layer === 'centerline') {
    setCenterLineVisible(visible);
  } else if (layer === 'tunnel') {
    layerState.showTunnel = visible; toggleTunnelModel();
  } else {
    if (!viewer.imageryLayers.length) throw new Error('当前没有可控制的影像图层');
    layerState.showMap = visible;
    if (agentAssembly.value) viewer.imageryLayers.get(0).show = visible;
    else toggleImagery();
  }
  viewer.scene.requestRender();
  return visible;
});

onMounted(() => {
  updateTime();
  timer = setInterval(updateTime, 1000);

  // 延迟一点启动，给 Viewer 初始化留出缓冲时间
  sceneInitTimer = setTimeout(initSceneData, 800);
  initialSceneTimer = setTimeout(() => {
    const requestedScene = route.query.scene;
    if (typeof requestedScene === 'string' && SCENE_DEFS[requestedScene]) {
      handleSelectScene(requestedScene);
      return;
    }
    if (route.query.view === 'line-overview') {
      flyToOverview();
    }
  }, 1200);
  loadApiData();
});

onBeforeUnmount(() => {
  sceneDisposed = true;
  clearTimeout(sceneInitTimer);
  clearTimeout(initialSceneTimer);
  releaseAgentLayerControl();
  clearFocusedTunnelSegment();
  clearInterval(timer);
  void resourceManager.release(['common.tunnel']);
  // 独立模块会销毁主页 Viewer，刻度尺必须同步释放，避免返回时复用旧场景实例。
  destroyMileageRuler();
  // 台车模型同样绑定主页 Viewer，路由离开时释放，返回后由初始化流程重新加载。
  removeJumboModel();
  if (worksiteClickHandler) {
    worksiteClickHandler.destroy();
    worksiteClickHandler = null;
  }
  removeTunnelEntities();
  const viewer = getViewer();
  if (viewer && !viewer.isDestroyed()) {
    // The shared tunnel remains available to the next module, but the design
    // grade colouring, labels and full-route loading belong to this page.
    void setDesignRockGradeModelEnabled(false, viewer);
    removeWorksiteEntities(viewer);
  }
  setTunnelTranslucent(false);
  setWindTunnelTranslucent(false);
});

</script>

<style scoped lang="scss">
.dashboard-container {
  position: relative; width: 100%; height: 100%; overflow: hidden;
  background-color: #000; font-family: "Microsoft YaHei", sans-serif; user-select: none;
}
.globe-layer {
  position: absolute; top: 0; left: 0; width: 100%; height: 100%; z-index: 0;
}

/* 隧洞围岩工作区：不改变 Cesium 画布尺寸，仅裁出被四周栏包围的圆角视窗。 */
.rock-workspace,
.platform-workspace {
  --rock-right-rail: 380px;
}
.rock-workspace .globe-layer,
.platform-workspace .globe-layer {
  clip-path: inset(60px var(--rock-right-rail) 210px 216px round 14px);
}
.rock-viewport-rim {
  position: absolute;
  z-index: 9;
  top: 60px;
  right: var(--rock-right-rail);
  bottom: 210px;
  left: 216px;
  border: 1px solid rgba(51, 205, 239, .38);
  border-radius: 14px;
  box-shadow:
    0 0 0 1px rgba(0, 58, 84, .7),
    0 0 24px rgba(0, 0, 0, .62),
    inset 0 0 20px rgba(0, 160, 215, .035);
  pointer-events: none;
}
.rock-workspace :deep(#volume-container),
.platform-workspace :deep(#volume-container) {
  clip-path: inset(60px var(--rock-right-rail) 210px 216px round 14px);
}
.platform-workspace .globe-layer,
.platform-workspace :deep(#volume-container) {
  clip-path: inset(60px var(--rock-right-rail) 0 216px round 14px);
}
.platform-workspace .rock-viewport-rim { bottom: 0; }
.rock-workspace :deep(.rock-stage-directory),
.platform-workspace :deep(.module-directory) {
  border-top-right-radius: 10px;
  box-shadow: 5px 0 24px rgba(0, 0, 0, .48);
}
.rock-workspace :deep(.pred-center-panel),
.rock-workspace :deep(.scene-data-panel.placement-right),
.platform-workspace :deep(.scene-ctrl-panel),
.platform-workspace :deep(.scene-data-panel.placement-right) {
  border-top-left-radius: 10px;
  box-shadow: -5px 0 24px rgba(0, 0, 0, .48);
}
.rock-research-panel {
  position: absolute;
  top: 60px;
  right: 0;
  width: var(--rock-right-rail, 380px);
  z-index: 18;
  color: #c7d5ea;
  background: rgba(0, 6, 18, 0.94);
  border-left: 1px solid rgba(0, 170, 255, 0.2);
}
.rock-workspace.rock-research-data .globe-layer,
.rock-workspace.rock-research-data :deep(#volume-container) {
  clip-path: inset(60px var(--rock-right-rail) 0 216px round 14px);
}
.rock-workspace.rock-research-data .rock-viewport-rim { bottom: 0; }
.rock-research-panel {
  bottom: 0;
  padding: 18px;
}
.rock-research-panel h2 { margin: 0 0 12px; font-size: 18px; }
.rock-research-panel p { margin: 0; color: #a8bed3; font-size: 14px; }
/* 原先贴底的图例移到三维视窗上缘，避免与统一底栏遮挡。 */
.rock-workspace :deep(.tsp-legend),
.rock-workspace :deep(.tem-legend) {
  top: 88px;
  bottom: auto;
}
.rock-workspace :deep(.tem-legend) {
  left: calc(50% - 58px);
}

/* Header */
.tech-header {
  position: absolute; top: 0; left: 0; width: 100%; height: 60px;
  min-width: 1200px; /* 设置最小宽度，防止缩小窗口时排版被挤压崩溃 */
  background: linear-gradient(to bottom, rgba(0, 20, 40, 0.95), rgba(0, 20, 40, 0.6));
  border-bottom: 1px solid rgba(0, 255, 255, 0.3);
  z-index: 10; display: flex; justify-content: space-between; align-items: center;
  box-shadow: 0 0 15px rgba(0, 255, 255, 0.2);
}
.header-left { display: flex; align-items: center; height: 100%; flex-shrink: 0; }

.title-container {
  position: relative;
  display: flex;
  align-items: center;
  height: 100%;
  padding: 0 40px 0 30px;
  background: linear-gradient(to right, rgba(0, 15, 30, 1), rgba(0, 50, 90, 1));
}

.title-container::after {
  content: '';
  position: absolute;
  right: -20px;
  top: 0;
  width: 40px;
  height: 100%;
  background: rgba(0, 50, 90, 1);
  transform: skewX(-25deg);
  border-right: 2px solid #00eaff;
  box-shadow: 2px 0 8px rgba(0, 234, 255, 0.4);
  z-index: 1;
}

.logo-text {
  position: relative;
  z-index: 2;
  font-size: 26px; font-weight: bold; color: #fff;
  text-shadow: 0 0 10px rgba(0, 255, 255, 0.8); letter-spacing: 2px;
  background: linear-gradient(180deg, #fff, #87cefa);
  -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent;
}
/* ── Header 占位区 ── */
.header-center {
  flex: 1;
  display: flex;
  justify-content: flex-start;
  padding-left: 20px; /* 减小左侧预留间距，使导航整体往左靠拢 */
  align-items: center;
  height: 100%;
}

/* ── 底部：里程进度条 + 关键指标 ── */
.bottom-metrics-bar {
  position: absolute;
  bottom: 0;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 30px;
  padding: 10px 40px;
  background: rgba(0, 15, 30, 0.85);
  border: 1px solid rgba(0, 200, 255, 0.2);
  border-bottom: none;
  border-radius: 12px 12px 0 0;
  backdrop-filter: blur(12px);
  box-shadow: 0 -4px 20px rgba(0, 0, 0, 0.5), 0 0 15px rgba(0, 255, 255, 0.1) inset;
  z-index: 10;
  min-width: 850px;
  pointer-events: all;
}

.bottom-metrics-bar .mileage-progress-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 1;
}

.bottom-metrics-bar .mileage-start,
.bottom-metrics-bar .mileage-end {
  font-size: 11px;
  color: rgba(0, 200, 255, 0.6);
  font-family: 'Consolas', monospace;
  white-space: nowrap;
  flex-shrink: 0;
}

.bottom-metrics-bar .workface-locate-btn {
  flex-shrink: 0;
  padding: 4px 10px;
  font-size: 11px;
  color: #00eaff;
  background: rgba(0, 150, 255, 0.12);
  border: 1px solid rgba(0, 200, 255, 0.35);
  border-radius: 4px;
  cursor: pointer;
  white-space: nowrap;
  font-family: "Microsoft YaHei", sans-serif;
  transition: all 0.15s;
}
.bottom-metrics-bar .workface-locate-btn:hover {
  background: rgba(0, 200, 255, 0.25);
  border-color: #00eaff;
  box-shadow: 0 0 8px rgba(0, 200, 255, 0.3);
}

.bottom-metrics-bar .mileage-track {
  flex: 1;
  height: 6px;
  background: rgba(0, 100, 180, 0.25);
  border-radius: 3px;
  border: 1px solid rgba(0, 150, 255, 0.2);
  position: relative;
  overflow: visible;
}

.bottom-metrics-bar .mileage-filled {
  height: 100%;
  background: linear-gradient(to right, rgba(0, 150, 255, 0.5), #00eaff);
  border-radius: 3px;
  box-shadow: 0 0 8px rgba(0, 234, 255, 0.5);
  transition: width 0.5s ease;
}

.bottom-metrics-bar .mileage-cursor {
  position: absolute;
  top: 50%;
  transform: translate(-50%, -50%);
  width: 10px;
  height: 10px;
  background: #fff;
  border: 3px solid #00eaff;
  border-radius: 50%;
  box-shadow: 0 0 10px rgba(0, 234, 255, 0.8);
  animation: cursor-pulse 2s ease-in-out infinite;
  cursor: default;
}

.bottom-metrics-bar .cursor-label {
  position: absolute;
  bottom: 14px;
  left: 50%;
  transform: translateX(-50%);
  font-size: 10px;
  color: #00eaff;
  white-space: nowrap;
  font-family: 'Consolas', monospace;
  background: rgba(0, 10, 24, 0.9);
  padding: 2px 4px;
  border-radius: 2px;
  border: 1px solid rgba(0, 200, 255, 0.4);
  pointer-events: none;
}

@keyframes cursor-pulse {
  0%, 100% { box-shadow: 0 0 6px rgba(0, 234, 255, 0.6); }
  50% { box-shadow: 0 0 14px rgba(0, 234, 255, 1); }
}

.bottom-metrics-bar .header-metrics {
  display: flex;
  gap: 24px;
  align-items: center;
  justify-content: flex-end;
  width: auto;
  padding-left: 24px;
  border-left: 1px dashed rgba(0, 200, 255, 0.15);
}

.bottom-metrics-bar .metric-chip {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1px;
}

.bottom-metrics-bar .chip-val {
  font-size: 18px;
  font-weight: bold;
  font-family: 'Consolas', monospace;
  line-height: 1;
}

.bottom-metrics-bar .chip-val .chip-unit { font-size: 11px; margin-left: 2px; }
.bottom-metrics-bar .chip-val.cyan { color: #00eaff; text-shadow: 0 0 10px rgba(0, 234, 255, 0.6); }
.bottom-metrics-bar .chip-val.orange { color: #ffaa00; text-shadow: 0 0 10px rgba(255, 170, 0, 0.5); }
.bottom-metrics-bar .chip-val.green { color: #44ff88; text-shadow: 0 0 10px rgba(68, 255, 136, 0.5); }

.bottom-metrics-bar .chip-desc {
  font-size: 10px;
  color: rgba(180, 220, 255, 0.5);
  letter-spacing: 0.5px;
}

/* ── 系统状态灯 ── */
.bottom-metrics-bar .sys-status-group {
  display: flex;
  gap: 12px;
  align-items: center;
  padding-right: 24px;
  border-right: 1px solid rgba(0, 200, 255, 0.15);
}

.bottom-metrics-bar .sys-status-item {
  display: flex;
  align-items: center;
  gap: 5px;
}

.bottom-metrics-bar .sys-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  animation: sys-breathe 2.5s ease-in-out infinite;

  &.dot-green  { background: #44ff88; box-shadow: 0 0 6px #44ff88; }
  &.dot-yellow { background: #ffcc00; box-shadow: 0 0 6px #ffcc00; }
  &.dot-red    { background: #ff4444; box-shadow: 0 0 6px #ff4444; }
}

@keyframes sys-breathe {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.55; }
}

.bottom-metrics-bar .sys-name {
  font-size: 11px;
  color: rgba(200, 240, 255, 0.6);
  letter-spacing: 0.5px;
}

.header-right { margin-right: 20px; display: flex; align-items: center; gap: 10px; flex-shrink: 0; }

.header-search-entry { position: relative; display: flex; align-items: center; }
.header-tools-entry { position: relative; display: flex; align-items: center; height: 100%; }
.header-tools-dropdown {
  position: absolute; z-index: 80; top: 52px; right: -80px;
  visibility: hidden; opacity: 0; transform: translateY(-5px);
  transition: opacity .16s ease, transform .16s ease, visibility .16s;
}
.header-tools-entry:hover .header-tools-dropdown,
.header-tools-entry:focus-within .header-tools-dropdown { visibility: visible; opacity: 1; transform: translateY(0); }
.header-icon-btn {
  width: 34px; height: 34px; padding: 0; display: grid; place-items: center;
  color: rgba(190, 225, 245, .78); background: transparent;
  border: 1px solid transparent; border-radius: 50%; cursor: pointer;
  transition: .18s ease; text-decoration: none;
}
.header-icon-btn svg { width: 19px; height: 19px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.header-icon-btn:hover,.header-icon-btn.active { color: #00eaff; background: rgba(0,180,255,.14); border-color: rgba(0,220,255,.42); box-shadow: 0 0 10px rgba(0,200,255,.2); }
.header-icon-btn.disabled { opacity: .3; cursor: not-allowed; box-shadow: none; }
.user-entry { margin-left: 1px; color: #c8e5f4; background: rgba(0,70,120,.18); border-color: rgba(0,170,255,.22); }
.header-search-popover { position: absolute; z-index: 80; top: 43px; right: -42px; padding: 8px; background: rgba(2,10,22,.96); border: 1px solid rgba(0,200,255,.34); box-shadow: 0 8px 24px rgba(0,0,0,.48),0 0 14px rgba(0,180,255,.12); backdrop-filter: blur(14px); }

.overview-btn {
  padding: 0 16px;
  height: 32px;
  background: linear-gradient(135deg, rgba(0, 80, 150, 0.45), rgba(0, 120, 200, 0.3));
  border: 1px solid rgba(0, 234, 255, 0.55);
  color: #00eaff;
  font-size: 13px;
  font-family: "Microsoft YaHei", sans-serif;
  letter-spacing: 1px;
  cursor: pointer;
  border-radius: 2px;
  white-space: nowrap;
  transition: background 0.15s, box-shadow 0.15s;
  box-shadow: 0 0 8px rgba(0, 234, 255, 0.15);
}
.overview-btn:hover {
  background: rgba(0, 234, 255, 0.18);
  box-shadow: 0 0 14px rgba(0, 234, 255, 0.35);
}
.copy-view-btn {
  width: 100%;
  margin-top: 10px;
  padding: 5px 0;
  background: transparent;
  border: 1px solid rgba(0, 234, 255, 0.3);
  color: rgba(0, 234, 255, 0.7);
  font-size: 12px;
  cursor: pointer;
  border-radius: 2px;
  transition: background 0.15s;
}
.copy-view-btn:hover {
  background: rgba(0, 234, 255, 0.1);
  color: #00eaff;
}
.date-time-group {
  display: flex; flex-direction: column; align-items: flex-end; justify-content: center;
  color: #00eaff; font-family: 'DIN', sans-serif; text-shadow: 0 0 5px rgba(0, 234, 255, 0.5);
}
.date-time-group .time { font-size: 24px; font-weight: bold; line-height: 1.1; }
.date-time-group .date { font-size: 14px; color: rgba(200, 240, 255, 0.8); letter-spacing: 1px; margin-top: 2px; }

/* Left Panel */
.agent-assembly-info {
  position: absolute; z-index: 10; top: 80px; left: 20px;
    max-height:calc(100% - 140px);overflow-y:auto;overscroll-behavior:contain;
  width: 280px; box-sizing: border-box; padding: 16px;
  color: #d9eff9; background: rgba(1, 17, 36, .91);
  border: 1px solid rgba(0, 190, 255, .4); border-left: 4px solid #00aaff;
  border-radius: 5px; box-shadow: 0 12px 30px rgba(0, 0, 0, .38);
}
.dashboard-container {
  --review-panel-width: 280px;
  --review-chart-height: clamp(236px, 32vh, 312px);
  --review-drawing-height: 42vh;
}
.dashboard-container[data-construction-review-stage] .agent-assembly-info { width: var(--review-panel-width); }
.agent-assembly-info--geology { max-height: calc(100% - var(--review-drawing-height) - 156px); }
.agent-assembly-info--blast-review { max-height: calc(100% - var(--review-chart-height) - 156px); }
.agent-assembly-info--hybrid-co { max-height: calc(100% - 496px); }
.dashboard-container[data-construction-review-stage='ventilation']
  :deep([data-ventilation-enhancement='chart']) { height: var(--review-chart-height) !important; }
.dashboard-container[data-construction-review-stage='blast']
  :deep([data-ventilation-owner='ventilation.co-analysis']) { display: none !important; }
.dashboard-container[data-construction-review-stage='handoff'] {
  --handoff-chart-width: min(470px, calc((100% - var(--review-chat-width, 380px) - 56px) / 2));
  --handoff-chart-height: clamp(196px, 29vh, 268px);
}
.dashboard-container[data-construction-review-stage='handoff'] :deep([data-air-review-slot]) {
  width: var(--handoff-chart-width) !important;
  height: var(--handoff-chart-height) !important;
}
.dashboard-container[data-construction-review-stage='handoff'] :deep([data-air-review-slot='temperature']) {
  left: calc(32px + var(--handoff-chart-width)) !important;
}
.dashboard-container[data-construction-review-stage='handoff'] :deep([data-air-review-slot] [data-chart-evidence]) { display: none; }
.agent-assembly-info:has([data-testid='blast-review-brief']) { width: 246px; padding: 12px 14px; }
.dashboard-container[data-construction-review-stage='handoff'] .agent-assembly-info:has(.mucking) {
  max-height: calc(100% - var(--handoff-chart-height) - 156px);
}
@media (min-width: 850px) and (max-width: 1250px) {
  .dashboard-container[data-construction-review-stage] {
    --review-panel-width: clamp(220px, 22vw, 266px);
    --review-drawing-height: 38vh;
    --review-chat-width: clamp(270px, 27vw, 330px);
  }
  .dashboard-container[data-construction-review-stage] :deep(.agent-root.docked.expanded) { width: var(--review-chat-width); }
  .dashboard-container[data-construction-review-stage] :deep(.agent-header) { gap: 5px; }
  .dashboard-container[data-construction-review-stage] :deep(.ah-title),
  .dashboard-container[data-construction-review-stage] :deep(.ah-task) { white-space: nowrap; }
  .dashboard-container[data-construction-review-stage] :deep(.ah-model) { display: none; }
  .dashboard-container[data-construction-review-stage] .agent-assembly-bottom { right: var(--review-chat-width); }
  .dashboard-container[data-construction-review-stage] .tech-header { min-width: 0; }
  .dashboard-container[data-construction-review-stage] .title-container { padding-inline: 16px 20px; }
  .dashboard-container[data-construction-review-stage] .logo-text { font-size: 19px; letter-spacing: 1px; white-space: nowrap; }
  .dashboard-container[data-construction-review-stage] .header-center { min-width: 0; overflow-x: auto; scrollbar-width: none; }
  .dashboard-container[data-construction-review-stage] .header-right { margin-right: 10px; }
  .dashboard-container[data-construction-review-stage='ventilation']
    :deep([data-ventilation-enhancement='chart']) { width: clamp(310px, 34vw, 425px) !important; }
  .dashboard-container[data-construction-review-stage='reveal'] :deep(.tsp-legend) {
    left: calc(26px + var(--review-panel-width));
    width: min(218px, 26vw);
    bottom: 56px;
  }
}
.agent-assembly-kicker { color: #45d5ff; font-size: 11px; letter-spacing: 2px; }
.task-purpose { overflow-wrap: anywhere; color: #d7eaf2; line-height: 1.5; }
.agent-assembly-info .task-source-mode { display: block; margin: 0 0 10px; color: #ffd19b; }
.agent-assembly-info h2 { margin: 6px 0 12px; color: white; font-size: 22px; }
.agent-assembly-info p, .agent-assembly-info small { color: #a9c8d8; font-size: 12px; line-height: 1.5; }
.agent-assembly-info ul { margin: 10px 0 12px; padding-left: 20px; font-size: 13px; line-height: 1.8; }
.agent-assembly-info li::marker { color: #00d4ff; }
.task-cut-controls { display: grid; gap: 8px; margin: 12px 0; color: #bce8f4; font-size: 12px; }
.task-view-controls { display: grid; gap: 6px; margin: 10px 0; }
.task-view-buttons { display: flex; flex-wrap: wrap; gap: 5px; }
.task-view-buttons button { padding: 5px 8px; color: #c9edff; background: #06314a; border: 1px solid #087caa; cursor: pointer; }
.task-view-buttons button[aria-pressed="true"] { color: #001824; background: #53d8f0; }
.task-cut-controls button { padding: 7px; border: 1px solid #087caa; background: #06314a; color: #d5f6ff; cursor: pointer; }
.task-cut-controls button:disabled { opacity: .5; cursor: wait; }
.agent-assembly-bottom {
  position: absolute; z-index: 10; bottom: 0; left: 20px; right: 380px;
  min-height: 46px; box-sizing: border-box; padding: 8px 18px;
  display: flex; align-items: center; gap: 24px;
  color: #c5e9f7; background: rgba(0, 18, 39, .92);
  border: 1px solid rgba(0, 190, 255, .3); border-bottom: 0;
  border-radius: 8px 8px 0 0; font-size: 12px;
}
.agent-assembly-bottom strong { color: #45d5ff; font-size: 14px; }
.agent-assembly-run { margin-left: auto; opacity: .65; font-family: Consolas, monospace; }
@media (max-width: 850px) {
  .agent-assembly-info { width: min(280px, calc(100vw - 40px)); }
  .agent-assembly-bottom { right: 0; gap: 10px; }
  .agent-assembly-run { display: none; }
}
.left-panel {
  position: absolute; top: 80px; left: 20px; 
  max-height: calc(100% - 100px); width: 280px;
  background: rgba(0, 15, 30, 0.75); border: 1px solid rgba(0, 150, 255, 0.3);
  border-left: 4px solid #00aaff; backdrop-filter: blur(10px);
  z-index: 10; padding: 15px; overflow-y: auto;
  display: flex; flex-direction: column; gap: 15px;
  scrollbar-width: thin; scrollbar-color: #00aaff rgba(0,0,0,0.3);
}
.left-panel::-webkit-scrollbar { width: 4px; }
.left-panel::-webkit-scrollbar-thumb { background: #00aaff; border-radius: 2px; }

.panel-title {
  color: #fff; font-size: 18px; font-weight: bold;
  border-bottom: 1px solid rgba(255, 255, 255, 0.2);
  padding-bottom: 10px; margin-bottom: 5px; text-align: left; 
}
.group-box { border: 1px solid rgba(0, 255, 255, 0.1); background: rgba(0, 0, 0, 0.2); }
.group-header {
  padding: 10px; background: rgba(0, 100, 255, 0.15); color: #00eaff;
  cursor: pointer; display: flex; justify-content: space-between; align-items: center;
  font-weight: bold; transition: 0.3s;
}
.group-header:hover { background: rgba(0, 100, 255, 0.3); }
.group-content { padding: 5px; }
.arrow { transition: transform 0.3s; font-size: 12px; }
.arrow.open { transform: rotate(180deg); }

/* Buttons */
.layer-btn {
  display: flex; align-items: center; justify-content: space-between;
  margin: 5px 0; padding: 10px 12px;
  border: 1px solid rgba(255, 255, 255, 0.1); background: rgba(255, 255, 255, 0.05);
  cursor: pointer; transition: all 0.3s; border-radius: 4px;
}
.layer-btn:hover {
  background: rgba(0, 234, 255, 0.15); transform: translateX(5px);
  border-color: rgba(0, 234, 255, 0.3);
}
.layer-btn.selected {
  background: linear-gradient(90deg, rgba(0, 234, 255, 0.3), rgba(0, 234, 255, 0.05));
  border: 1px solid #00eaff; box-shadow: 0 0 10px rgba(0, 234, 255, 0.2);
}
.layer-btn .btn-icon { width: 24px; text-align: center; margin-right: 8px; font-size: 16px; }
.layer-btn .btn-text { flex: 1; color: rgba(255, 255, 255, 0.85); font-size: 15px; }
.layer-btn.selected .btn-text { color: #fff; font-weight: bold; }
.layer-btn .btn-arrow { font-size: 12px; color: #555; transition: 0.3s; }
.layer-btn.selected .btn-arrow { color: #00eaff; transform: translateX(3px); }

/* Floating Panel */
.floating-panel {
  position: absolute; width: 220px;
  background: rgba(0, 15, 30, 0.85); border: 1px solid #00eaff;
  box-shadow: 0 0 20px rgba(0, 200, 255, 0.2);
  z-index: 20; border-radius: 4px; overflow: hidden;
}
.drag-header {
  padding: 10px 15px; background: rgba(0, 100, 200, 0.6); color: #fff;
  font-size: 14px; font-weight: bold; cursor: move; display: flex; justify-content: space-between; align-items: center;
}
.drag-collapse {
  cursor: pointer; margin-right: 8px; font-size: 12px;
  &:hover { color: #00eaff; }
}
.drag-content { padding: 15px; }
.checkbox-item { display: flex; align-items: center; color: #ccc; margin-bottom: 10px; cursor: pointer; }
.checkbox-item:last-child { margin-bottom: 0; }
.checkbox-item input { display: none; }
.custom-check {
  width: 16px; height: 16px; border: 1px solid #00eaff; margin-right: 10px;
  display: flex; align-items: center; justify-content: center;
}
.checkbox-item input:checked + .custom-check::after {
  content: '✓'; color: #00eaff; font-size: 12px; font-weight: bold;
}
.tune-toggle {
  margin-left: auto; cursor: pointer; color: rgba(0,234,255,0.5); font-size: 13px;
  &:hover { color: #00eaff; }
}
.rock-tune {
  margin-top: 8px; padding: 8px; border-top: 1px solid rgba(0,234,255,0.15);
  display: flex; flex-direction: column; gap: 6px;
}
.tune-row { display: flex; align-items: center; gap: 6px; }
.tune-label { color: #aaa; font-size: 12px; width: 54px; flex-shrink: 0; }
.tune-input {
  flex: 1; background: rgba(0,20,40,0.8); border: 1px solid rgba(0,234,255,0.3);
  color: #00eaff; font-size: 12px; padding: 2px 4px; border-radius: 2px; width: 0;
  &:focus { outline: none; border-color: #00eaff; }
}
.tune-drag-btn {
  margin-top: 4px; padding: 4px 0; background: transparent;
  border: 1px solid rgba(255,200,0,0.45); color: rgba(255,200,0,0.8);
  font-size: 12px; cursor: pointer; border-radius: 2px; width: 100%;
  &:hover { background: rgba(255,200,0,0.1); }
  &.active { background: rgba(255,200,0,0.2); color: #ffcc00; border-color: #ffcc00; box-shadow: 0 0 8px rgba(255,200,0,0.3); }
}
.tune-drag-hint {
  font-size: 11px; color: rgba(255,200,0,0.7); text-align: center; padding: 2px 0;
}
.tune-copy-btn {
  margin-top: 4px; padding: 4px 0; background: transparent;
  border: 1px solid rgba(0,234,255,0.35); color: rgba(0,234,255,0.8);
  font-size: 12px; cursor: pointer; border-radius: 2px;
  &:hover { background: rgba(0,234,255,0.1); color: #00eaff; }
}
.terrain-alpha-row {
  display: flex; align-items: center; gap: 8px; margin-top: 10px;
  border-top: 1px solid rgba(0, 234, 255, 0.15); padding-top: 10px;
}
.terrain-alpha-label { color: #ccc; font-size: 13px; white-space: nowrap; }
.terrain-alpha-slider {
  flex: 1; height: 4px; cursor: pointer;
  accent-color: #00eaff;
}
.terrain-alpha-value { color: #00eaff; font-size: 12px; min-width: 32px; text-align: right; }

.xray-row {
  display: flex; align-items: center; margin-top: 4px; margin-bottom: 4px;
  padding-left: 26px;
}
.xray-btn {
  padding: 4px 12px; border: 1px solid rgba(0, 200, 255, 0.25); border-radius: 3px;
  background: rgba(0, 200, 255, 0.08); color: rgba(180, 220, 255, 0.7);
  font-size: 12px; cursor: pointer; transition: .15s;
}
.xray-btn:hover { background: rgba(0, 200, 255, 0.18); color: #fff; }
.xray-btn.active {
  background: rgba(0, 200, 255, 0.22); border-color: #00eaff;
  color: #00eaff; box-shadow: 0 0 6px rgba(0, 234, 255, 0.3);
}

/* ── 快捷侧边栏（地图模式） ────────────────────────────── */
.quick-sidebar {
  position: absolute;
  top: 60px;
  left: 0;
  width: 200px;
  max-height: calc(100% - 80px);
  background: rgba(0, 12, 28, 0.88);
  border-right: 2px solid rgba(0, 170, 255, 0.35);
  border-top: 1px solid rgba(0, 170, 255, 0.2);
  backdrop-filter: blur(12px);
  z-index: 10;
  display: flex;
  flex-direction: row;
  overflow: hidden;
  transition: width 0.3s ease;

  &.collapsed {
    width: 40px;
  }
}

.sidebar-toggle-btn {
  flex-shrink: 0;
  width: 40px;
  height: 100%;
  min-height: 120px;
  background: rgba(0, 80, 160, 0.25);
  border: none;
  border-right: 1px solid rgba(0, 170, 255, 0.2);
  color: #00aaff;
  cursor: pointer;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding-top: 18px;
  transition: background 0.2s;

  &:hover { background: rgba(0, 120, 220, 0.4); }

  .toggle-icon { font-size: 13px; }
}

.sidebar-inner {
  flex: 1;
  overflow-y: auto;
  padding: 14px 12px;
  scrollbar-width: thin;
  scrollbar-color: #00aaff transparent;
}

.sidebar-title {
  color: #fff;
  font-size: 15px;
  font-weight: bold;
  letter-spacing: 1px;
  padding-bottom: 10px;
  margin-bottom: 12px;
  border-bottom: 1px solid rgba(0, 170, 255, 0.25);
  display: flex;
  align-items: center;
  gap: 6px;

  .title-deco {
    display: inline-block;
    width: 4px;
    height: 14px;
    background: linear-gradient(to bottom, #00eaff, #0066cc);
    border-radius: 2px;
  }
}

.sidebar-group {
  margin-bottom: 10px;
}

.sidebar-group-label {
  font-size: 11px;
  color: rgba(0, 200, 255, 0.6);
  letter-spacing: 1px;
  text-transform: uppercase;
  margin-bottom: 6px;
  padding-left: 4px;
}

.sidebar-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  margin-bottom: 4px;
  border: 1px solid rgba(0, 200, 255, 0.15);
  background: rgba(0, 100, 200, 0.1);
  border-radius: 4px;
  cursor: pointer;
  transition: all 0.25s;
  color: rgba(255, 255, 255, 0.85);
  font-size: 14px;

  &:hover {
    background: rgba(0, 200, 255, 0.2);
    border-color: rgba(0, 234, 255, 0.5);
    transform: translateX(4px);
    color: #fff;

    .item-arrow { color: #00eaff; transform: translateX(3px); }
  }

  .item-icon { font-size: 15px; color: #00aaff; }
  .item-text { flex: 1; }
  .item-arrow { font-size: 11px; color: #444; transition: all 0.2s; }
}

/* 侧边栏淡入淡出过渡 */
.sidebar-fade-enter-active,
.sidebar-fade-leave-active { transition: opacity 0.2s ease; }
.sidebar-fade-enter-from,
.sidebar-fade-leave-to   { opacity: 0; }

/* ── 返回地图按钮（模型视图模式） ───────────────────────── */
.back-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 8px 12px;
  margin-bottom: 12px;
  background: rgba(0, 60, 120, 0.4);
  border: 1px solid rgba(0, 170, 255, 0.4);
  border-radius: 4px;
  color: #00eaff;
  font-size: 13px;
  font-family: "Microsoft YaHei", sans-serif;
  cursor: pointer;
  transition: all 0.2s;
  letter-spacing: 1px;

  &:hover {
    background: rgba(0, 100, 200, 0.5);
    border-color: #00eaff;
    box-shadow: 0 0 10px rgba(0, 200, 255, 0.25);
  }

  .back-icon { font-size: 15px; }
}

// ── 隧道加载动画 ──────────────────────────────────────────
.tunnel-loading-overlay {
  position: fixed;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  z-index: 100;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  padding: 22px 30px;
  background: rgba(0, 8, 22, 0.85);
  border: 1px solid rgba(0, 170, 255, 0.3);
  border-radius: 8px;
  backdrop-filter: blur(6px);
  pointer-events: none;
}

.tunnel-loading-spinner {
  width: 34px;
  height: 34px;
  border: 3px solid rgba(0, 170, 255, 0.2);
  border-top-color: #00eaff;
  border-radius: 50%;
  animation: tunnel-loading-spin 0.8s linear infinite;
}

@keyframes tunnel-loading-spin {
  to { transform: rotate(360deg); }
}

.tunnel-loading-text {
  font-size: 13px;
  color: rgba(180, 220, 255, 0.85);
  font-family: "Microsoft YaHei", sans-serif;
  letter-spacing: 1px;
}

.tunnel-loading-fade-enter-active,
.tunnel-loading-fade-leave-active {
  transition: opacity 0.25s ease;
}
.tunnel-loading-fade-enter-from,
.tunnel-loading-fade-leave-to {
  opacity: 0;
}
</style>
