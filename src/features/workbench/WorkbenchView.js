// 工作台主视图：看板、任务编辑、子任务、备注、标签、外观与全局搜索。

(function () {
  const { reactive, ref, computed, nextTick, onMounted, onBeforeUnmount } = Vue;

  const api = window.mimoon;
  const icons = window.HeroIcons;
  const options = window.MiWorkbenchOptions;
  const helpers = window.MiWorkbenchHelpers;
  const {
    BUILTIN_IDS,
    PROGRAMMER_COLUMNS,
    CLERICAL_COLUMNS,
    ALL_PRESET_COLUMNS,
    PRESETS,
    MAX_COLUMNS,
    MAX_VISIBLE_COLUMNS,
    FIXED_COLUMN_ID,
    appearanceModes,
    backgroundPresets,
    solidSwatches,
    settingsSections,
    noteSizePresets,
    noteSkins,
  } = options;
  const {
    uid,
    accentFor,
    priorityLabel,
    isBuiltinTag,
    tagAccent,
    formatDue,
    isOverdue,
    formatTime,
    formatTableTime,
    taskWorkHours,
    normalizeSolid,
    noteInt,
    noteOpacity,
    achievedDate,
    formatDateInput,
  } = helpers;

  const WorkbenchView = {
    components: {
      CommandPalette: window.MiCommandPalette,
      RichTextEditor: window.MiRichTextEditor,
      PrioritySelector: window.MiPrioritySelector,
      SubtaskStatusSelector: window.MiSubtaskStatusSelector,
      BiBoard: window.MiBiBoard,
    },
    template: `
      <div
        class="wb"
        :data-bg="appearance.background"
        :style="{ '--wb-solid-bg': appearance.solid }"
      >
        <div class="wb-ambient" aria-hidden="true">
          <i class="wb-orb orb-a"></i>
          <i class="wb-orb orb-b"></i>
          <i class="wb-orb orb-c"></i>
          <i class="wb-orb orb-d"></i>
          <i class="wb-grain"></i>
        </div>

        <header class="wb-titlebar">
          <div class="wb-brand">
            <img class="wb-mark" src="electron/assets/icon.png" alt="" />
            <span class="wb-brand-name">miMoon 月伴</span>
            <span class="wb-brand-divider"></span>
            <span class="wb-brand-page">工作台</span>
          </div>

          <nav class="wb-nav" aria-label="工作台页面">
            <span
              class="wb-nav-indicator"
              aria-hidden="true"
              :style="{ transform: 'translateX(' + activeNavIndex * 100 + '%)' }"
            ></span>
            <button
              type="button"
              :class="{ active: view === 'board' || (view === 'task' && taskOrigin === 'board') }"
              @click="switchView('board')"
            >看板</button>
            <button
              type="button"
              :class="{ active: view === 'all-tasks' || (view === 'task' && taskOrigin === 'all-tasks') }"
              @click="switchView('all-tasks')"
            >全部任务</button>
            <button
              type="button"
              :class="{ active: view === 'bi' || (view === 'task' && taskOrigin === 'bi') }"
              @click="switchView('bi')"
            >数据看板</button>
            <button
              type="button"
              :class="{ active: view === 'recycle' }"
              @click="switchView('recycle')"
            >回收站</button>
            <button
              type="button"
              :class="{ active: weeklyOpen }"
              @click="openWeeklyReport"
            >周报</button>
            <button
              type="button"
              :class="{ active: view === 'settings' }"
              @click="switchView('settings')"
            >工作台设置</button>
          </nav>

          <div class="wb-titlebar-tools">
            <button
              class="wb-search-trigger"
              type="button"
              title="搜索任务或命令（Ctrl K）"
              @click="openPalette"
            >
              <span class="icon" v-html="icon('search')"></span>
              <span class="wb-search-label">搜索任务</span>
              <span class="shortcut-hint" aria-hidden="true">
                <span class="keycap"><span class="keycap__body"><span class="keycap__face">Ctrl</span></span></span>
                <span class="keycap"><span class="keycap__body"><span class="keycap__face">K</span></span></span>
              </span>
            </button>

            <div class="wb-window-actions">
              <button
                class="wb-win-btn"
                type="button"
                aria-label="最小化"
                title="最小化"
                @click="minimizeWindow"
              ><span class="icon" v-html="icon('windowMin')"></span></button>
              <button
                class="wb-win-btn wb-max-toggle"
                type="button"
                :aria-label="maximized ? '还原' : '最大化'"
                :title="maximized ? '还原' : '最大化'"
                @click="toggleMaximize"
              >
                <span :key="maximized ? 'compress' : 'expand'" class="wb-max-glyph" aria-hidden="true">
                  <svg v-if="!maximized" viewBox="0 0 448 512" xmlns="http://www.w3.org/2000/svg">
                    <path d="M32 32C14.3 32 0 46.3 0 64v96c0 17.7 14.3 32 32 32s32-14.3 32-32V96h64c17.7 0 32-14.3 32-32s-14.3-32-32-32H32zM64 352c0-17.7-14.3-32-32-32s-32 14.3-32 32v96c0 17.7 14.3 32 32 32h96c17.7 0 32-14.3 32-32s-14.3-32-32-32H64V352zM320 32c-17.7 0-32 14.3-32 32s14.3 32 32 32h64v64c0 17.7 14.3 32 32 32s32-14.3 32-32V64c0-17.7-14.3-32-32-32H320zM448 352c0-17.7-14.3-32-32-32s-32 14.3-32 32v64H320c-17.7 0-32 14.3-32 32s14.3 32 32 32h96c17.7 0 32-14.3 32-32V352z"></path>
                  </svg>
                  <svg v-else viewBox="0 0 448 512" xmlns="http://www.w3.org/2000/svg">
                    <path d="M160 64c0-17.7-14.3-32-32-32s-32 14.3-32 32v64H32c-17.7 0-32 14.3-32 32s14.3 32 32 32h96c17.7 0 32-14.3 32-32V64zM32 320c-17.7 0-32 14.3-32 32s14.3 32 32 32H96v64c0 17.7 14.3 32 32 32s32-14.3 32-32V352c0-17.7-14.3-32-32-32H32zM352 64c0-17.7-14.3-32-32-32s-32 14.3-32 32v96c0 17.7 14.3 32 32 32h96c17.7 0 32-14.3 32-32s-14.3-32-32-32H352V64zM320 320c-17.7 0-32 14.3-32 32v96c0 17.7 14.3 32 32 32s32-14.3 32-32V384h64c17.7 0 32-14.3 32-32s-14.3-32-32-32H320z"></path>
                  </svg>
                </span>
              </button>
              <button
                class="wb-win-btn close"
                type="button"
                aria-label="关闭"
                title="关闭"
                @click="closeWindow"
              ><span class="icon" v-html="icon('close')"></span></button>
            </div>
          </div>
        </header>

        <main v-if="view === 'board'" class="wb-main wb-board-view">
          <div v-if="loading || fatalError" class="wb-state">
            <template v-if="loading">正在加载任务…</template>
            <template v-else>
              <p>{{ fatalError }}</p>
              <button class="wb-btn ghost" type="button" @click="loadBoard">重新加载</button>
            </template>
          </div>

          <template v-else>
            <header class="wb-pagebar">
              <div class="wb-page-title">
                <span class="wb-eyebrow">TASK BOARD</span>
                <h1>任务看板</h1>
              </div>

              <button
                class="wb-note-launch"
                type="button"
                :class="{ 'is-open': note.open }"
                title="打开便签窗口"
                @click="openNoteWindow"
              >
                <span class="icon" v-html="icon(note.open ? 'bookmarkSolid' : 'bookmark')"></span>
                <span>便签</span>
                <em v-if="note.pinnedIds.length">{{ note.pinnedIds.length }}</em>
              </button>

              <div class="wb-data-actions">
                <button
                  class="wb-note-launch wb-data-btn"
                  type="button"
                  title="把看板、标签和任务导出成 JSON 备份"
                  :disabled="dataBusy"
                  @click="exportTasks"
                >
                  <span class="icon" v-html="icon('arrowDownTray')"></span>
                  <span>导出</span>
                </button>
                <button
                  class="wb-note-launch wb-data-btn"
                  type="button"
                  title="从 JSON 备份导入任务（可合并或替换）"
                  :disabled="dataBusy"
                  @click="pickImport"
                >
                  <span class="icon" v-html="icon('arrowUpTray')"></span>
                  <span>导入</span>
                </button>
              </div>

              <div class="wb-stat-row">
                <span class="wb-stat">
                  <b>{{ stats.total }}</b><em>全部</em>
                </span>
                <span class="wb-stat doing">
                  <b>{{ stats.doing }}</b><em>进行中</em>
                </span>
                <span class="wb-stat done">
                  <b>{{ stats.done }}</b><em>已完成</em>
                </span>
                <span class="wb-stat overdue" :class="{ quiet: !stats.overdue }">
                  <b>{{ stats.overdue }}</b><em>逾期</em>
                </span>
              </div>

              <span v-if="saveError" class="wb-save error">{{ saveError }}</span>
              <span v-if="dataNotice" class="wb-save" :class="{ error: dataNoticeError }">{{ dataNotice }}</span>

              <button class="wb-primary" type="button" @click="openQuickCreate()">
                <span class="icon" v-html="icon('bolt')"></span>快速创建
              </button>

              <div class="wb-trophy-wrap">
                <button
                  class="wb-trophy"
                  type="button"
                  :class="{ 'is-over': trophyOver, 'has-items': achievedTasks.length }"
                  :title="achievedTasks.length
                    ? '大功告成 ' + achievedTasks.length + ' 件 · 点击查看'
                    : '把任务拖到这里，标记大功告成'"
                  :aria-label="'大功告成 ' + achievedTasks.length + ' 件'"
                  :aria-expanded="achievedOpen"
                  @dragover="onTrophyDragOver"
                  @dragleave="onTrophyDragLeave"
                  @drop="onTrophyDrop"
                  @click.stop="toggleAchievedPanel"
                >
                  <span class="wb-trophy-icon" v-html="icon('trophy')"></span>
                  <span class="wb-trophy-text">
                    <b>{{ achievedTasks.length }}</b>
                    <em>大功告成</em>
                  </span>
                </button>

                <Transition name="wb-trophy-pop">
                  <div v-if="achievedOpen" class="wb-trophy-panel" @click.stop>
                    <header class="wb-trophy-panel-head">
                      <span class="wb-trophy-panel-icon" v-html="icon('trophy')"></span>
                      <div>
                        <b>大功告成</b>
                        <em>{{ achievedTasks.length }} 件 · 拖回看板就能撤销</em>
                      </div>
                      <button type="button" aria-label="关闭" @click="achievedOpen = false">×</button>
                    </header>
                    <p v-if="!achievedTasks.length" class="wb-trophy-empty">
                      把任务拖到奖杯上，它就彻底完成了。
                    </p>
                    <ul v-else class="wb-trophy-list">
                      <li
                        v-for="task in achievedTasks.slice(0, 24)"
                        :key="task.id"
                        draggable="true"
                        @dragstart="onDragStart($event, task)"
                        @dragend="onDragEnd"
                      >
                        <span class="wb-trophy-title">{{ task.title }}</span>
                        <time>{{ achievedDate(task) }}</time>
                        <button type="button" @click="restoreAchievedTask(task)">放回看板</button>
                      </li>
                    </ul>
                  </div>
                </Transition>
              </div>
            </header>

            <div v-if="importPreview" class="wb-import-bar">
              <span class="wb-import-icon" v-html="icon('arrowUpTray')"></span>
              <div class="wb-import-copy">
                <b>{{ importPreview.fileName }}</b>
                <em>
                  {{ importPreview.summary.tasks }} 个任务<template
                    v-if="importPreviewDate"
                  > · 导出于 {{ importPreviewDate }}</template>
                </em>
              </div>
              <button class="wb-btn" type="button" :disabled="dataBusy" @click="applyImport('merge')">
                合并到看板
              </button>
              <button
                class="wb-btn ghost"
                type="button"
                :disabled="dataBusy"
                @click="applyImport('replace')"
              >
                替换现有任务
              </button>
              <button class="wb-btn ghost" type="button" :disabled="dataBusy" @click="cancelImport">
                取消
              </button>
            </div>

            <div class="wb-board" :style="{ '--wb-columns': visibleColumns.length }">
              <section
                v-for="column in visibleColumns"
                :key="column.id"
                class="wb-column"
                :class="{ 'is-over': dragOverColumn === column.id }"
                :style="{ '--col-accent': accentFor(column) }"
                :data-column-id="column.id"
                @dragover="onColumnDragOver($event, column)"
                @dragleave="onColumnDragLeave($event, column)"
                @drop="onColumnDrop($event, column)"
              >
                <header class="wb-col-head">
                  <span class="wb-col-dot"></span>
                  <h2>{{ column.title }}</h2>
                  <span class="wb-col-count">{{ columnTaskCount(column) }}</span>
                  <button
                    class="wb-col-add"
                    type="button"
                    :aria-label="'在「' + column.title + '」新建任务'"
                    @click="openTaskPage(null, column.id)"
                  >
                    <span class="icon" v-html="icon('plus')"></span>
                  </button>
                </header>

                <div class="wb-col-body">
                  <div class="wb-task-list">
                    <article
                      v-for="task in columnTasks(column)"
                      :key="task.id"
                      class="wb-task"
                      :class="{ dragging: draggedId === task.id, 'is-paused': taskPaused(task) }"
                      draggable="true"
                      tabindex="0"
                      role="button"
                      @click="openTaskPage(task)"
                      @keydown.enter.prevent="openTaskPage(task)"
                      @contextmenu.prevent.stop="openTaskContextMenu(task, $event)"
                      @auxclick.prevent="onTaskAuxClick($event, task)"
                      @dragstart="onDragStart($event, task)"
                      @dragend="onDragEnd"
                    >
                      <button
                        class="wb-task-bookmark"
                        type="button"
                        :class="{ active: isNotePinned(task.id) }"
                        :title="isNotePinned(task.id) ? '取消固定便签' : '固定便签'"
                        :aria-label="isNotePinned(task.id) ? '取消固定便签' : '固定便签'"
                        :aria-pressed="isNotePinned(task.id)"
                        draggable="false"
                        @click.stop="toggleNotePin(task)"
                        @keydown.enter.stop
                        @pointerdown.stop
                      ><span class="icon" v-html="icon(isNotePinned(task.id) ? 'bookmarkSolid' : 'bookmark')"></span></button>
                      <div class="wb-task-title">{{ task.title }}</div>
                      <p v-if="notePreview(task.note)" class="wb-task-note">{{ notePreview(task.note) }}</p>
                      <div class="wb-task-foot">
                        <span class="wb-priority" :class="task.priority">{{ priorityLabel(task.priority) }}</span>
                        <span
                          v-if="taskPaused(task)"
                          class="wb-task-work is-paused"
                          title="工时已暂停，右键可继续"
                        >
                          <span class="icon" v-html="icon('pause')"></span>已暂停
                        </span>
                        <span
                          v-else-if="taskWorkHoursText(task)"
                          class="wb-task-work"
                          title="当前工时"
                        >
                          <span class="icon" v-html="icon('clock')"></span>{{ taskWorkHoursText(task) }}
                        </span>
                        <span
                          v-if="task.due"
                          class="wb-due"
                          :class="{ overdue: isOverdue(task) }"
                        >
                          <span class="icon" v-html="icon('calendar')"></span>{{ formatDue(task.due, task.dueTime) }}
                        </span>
                      </div>
                    </article>
                  </div>

                  <div v-if="!columnTasks(column).length" class="wb-empty">
                    <span>拖入任务，或点 + 新建</span>
                  </div>
                </div>
              </section>
            </div>
          </template>
        </main>

        <main v-else-if="view === 'task'" class="wb-main wb-task-page">
          <header class="wb-task-head">
            <button class="wb-back" type="button" @click="leaveTaskPage(taskOrigin)">
              <span class="icon" v-html="icon('arrowLeft')"></span>
              {{ taskBackLabel }}
            </button>

            <div class="wb-task-head-title">
              <span v-if="!isNewTask" class="wb-eyebrow">TASK DETAIL</span>
              <h1>{{ isNewTask ? '新建任务' : (taskDraft.title.trim() || '编辑任务') }}</h1>
            </div>

            <div class="wb-task-badges">
              <span
                class="wb-task-status-badge"
                :class="{ 'is-achieved': taskDraft.finalizedAt }"
                :style="{
                  '--col-accent': taskDraft.finalizedAt
                    ? '#c08a2e'
                    : accentForColumn(taskDraft.columnId),
                }"
              ><i></i>{{ taskDraft.finalizedAt ? '大功告成' : columnTitle(taskDraft.columnId) }}</span>
              <span class="wb-task-priority-badge" :class="taskDraft.priority">
                {{ priorityLabel(taskDraft.priority) }}优先级
              </span>
            </div>

            <span class="wb-save" :class="{ error: !!taskPageError }">{{ taskSaveLabel }}</span>

            <div class="wb-task-nav" aria-label="任务导航">
              <button
                class="wb-task-nav-btn"
                type="button"
                :disabled="!previousTask"
                :title="previousTask ? '上一个：' + previousTask.title : '已经是第一个任务'"
                aria-label="上一个任务"
                @click="navigateTask(-1)"
              >
                <span class="icon" v-html="icon('arrowLeft')"></span>
              </button>
              <button
                class="wb-task-nav-btn"
                type="button"
                :disabled="!nextTask"
                :title="nextTask ? '下一个：' + nextTask.title : '已经是最后一个任务'"
                aria-label="下一个任务"
                @click="navigateTask(1)"
              >
                <span class="icon" v-html="icon('arrowRight')"></span>
              </button>
            </div>

            <div class="wb-task-actions">
              <div
                v-if="!isNewTask"
                ref="deleteActionRef"
                class="wb-hold-delete"
                :class="{ 'is-holding': deleteHoldActive, 'is-crashing': deleteCrashing }"
              >
                <span class="wb-hold-progress" aria-hidden="true"></span>
                <span class="wb-hold-head" aria-hidden="true"></span>
                <span class="wb-hold-crack" aria-hidden="true"></span>
                <span class="wb-tear wb-tear--left" aria-hidden="true">
                  <span class="wb-tear__label">删除</span>
                </span>
                <span class="wb-tear wb-tear--right" aria-hidden="true">
                  <span class="wb-tear__label">删除</span>
                </span>
                <button
                  class="wb-action wb-action--danger"
                  type="button"
                  aria-label="长按删除任务"
                  title="长按删除任务"
                  @pointerdown="startDeleteHold"
                  @pointerup="endDeleteHold"
                  @pointercancel="cancelDeleteHold"
                  @lostpointercapture="cancelDeleteHold"
                  @keydown="onDeleteKeydown"
                  @keyup="onDeleteKeyup"
                  @contextmenu.prevent
                >
                  <span class="wb-action__fill" aria-hidden="true"></span>
                  <span class="wb-action__icon" v-html="icon('close')"></span>
                  <span class="wb-action__label">删除</span>
                </button>
                <span class="wb-hold-particles" aria-hidden="true">
                  <span
                    v-for="particle in deleteParticles"
                    :key="particle.id"
                    class="wb-hold-particle"
                    :style="particle.style"
                  ></span>
                </span>
              </div>

              <button
                class="wb-action wb-action--complete"
                type="button"
                :disabled="!taskDraft.title.trim()"
                aria-label="完成并返回看板"
                @click="finishTaskPage"
              >
                <span class="wb-action__icon" v-html="icon('check')"></span>
                <span class="wb-action__label">完成</span>
              </button>
            </div>
          </header>

          <div class="wb-task-scroll">
            <div class="wb-task-layout">
              <div class="wb-task-main">
                <section class="wb-task-title-card">
                  <input
                    ref="taskTitleInput"
                    v-model="taskDraft.title"
                    maxlength="200"
                    placeholder="任务标题"
                    @input="onTaskFieldChange"
                  />
                  <div class="wb-task-submeta">
                    <span>更新于 {{ formatTime(taskDraft.updatedAt) }}</span>
                    <span v-if="taskDraft.id">ID {{ taskDraft.id }}</span>
                  </div>
                </section>

                <section class="wb-task-card wb-task-content-card">
                  <header class="wb-task-card-head">
                    <h2>任务内容</h2>
                    <span>支持格式、列表、代码、图片与 Markdown</span>
                  </header>
                  <rich-text-editor
                    :model-value="taskDraft.note"
                    placeholder="写清需求背景、实现方案、验收标准或下一步…"
                    @update:model-value="onTaskNoteChange"
                  />
                </section>

                <section class="wb-task-card wb-subtask-card">
                  <header class="wb-task-card-head">
                    <h2>子任务</h2>
                    <span class="wb-subtask-count">{{ taskSubtaskProgress.done }} / {{ taskSubtaskProgress.total }}</span>
                  </header>

                  <form class="wb-subtask-add" @submit.prevent="addSubtask">
                    <input
                      ref="taskSubtaskInput"
                      v-model="taskSubtaskDraft"
                      maxlength="200"
                      placeholder="添加子任务标题，回车确认"
                      aria-label="添加子任务"
                    />
                    <button
                      class="wb-subtask-submit wb-add-orb"
                      :class="{ 'is-springing': springingAction === 'subtask' }"
                      type="submit"
                      aria-label="添加子任务"
                      title="添加子任务"
                      @click="springTap('subtask')"
                    >
                      <span class="icon" aria-hidden="true" v-html="icon('plus')"></span>
                    </button>
                  </form>

                  <div v-if="taskDraft.subtasks.length" class="wb-subtask-list">
                    <article
                      v-for="item in taskDraft.subtasks"
                      :key="item.id"
                      class="wb-subtask-item"
                      title="右键打开子任务菜单"
                      :class="{
                        done: item.done,
                        'is-dragging': subtaskDragId === item.id,
                        'is-drop-before': subtaskDropId === item.id && !subtaskDropAfter,
                        'is-drop-after': subtaskDropId === item.id && subtaskDropAfter,
                      }"
                      @contextmenu.prevent.stop="openSubtaskMenu(item, $event)"
                      @dragover.prevent="onSubtaskDragOver($event, item)"
                      @drop.prevent="onSubtaskDrop($event, item)"
                    >
                      <header class="wb-subtask-item-head">
                        <span
                          class="wb-subtask-drag"
                          draggable="true"
                          role="button"
                          tabindex="0"
                          title="拖动排序"
                          aria-label="拖动排序"
                          @dragstart="onSubtaskDragStart($event, item)"
                          @dragend="onSubtaskDragEnd"
                        ></span>

                        <label class="wb-subtask-checkwrap">
                          <input
                            :id="'subtask-check-' + item.id"
                            type="checkbox"
                            :checked="item.done"
                            :aria-label="'子任务：' + item.title"
                            @change="toggleSubtask(item)"
                          />
                          <span class="wb-check-visual" aria-hidden="true"></span>
                          <span class="wb-subtask-spark" aria-hidden="true"></span>
                        </label>

                        <span class="wb-subtask-title-wrap">
                          <input
                            class="wb-subtask-title-input"
                            :value="item.title"
                            maxlength="200"
                            aria-label="子任务标题"
                            @input="onSubtaskTitleInput(item, $event)"
                          />
                        </span>

                        <subtask-status-selector
                          class="wb-subtask-status-tags"
                          :model-value="item.status || (item.done ? 'done' : 'todo')"
                          @select="onSubtaskStatusChange(item, $event)"
                        />

                        <div class="wb-subtask-actions">
                          <button
                            class="wb-subtask-action"
                            :class="{ active: isSubtaskPanelOpen(item, 'content') }"
                            type="button"
                            data-tooltip="内容"
                            aria-label="任务内容"
                            :aria-expanded="isSubtaskPanelOpen(item, 'content')"
                            @click="toggleSubtaskPanel(item, 'content')"
                          ><span class="icon" v-html="icon('file')"></span></button>
                          <button
                            class="wb-subtask-action"
                            :class="{ active: isSubtaskPanelOpen(item, 'note') }"
                            type="button"
                            data-tooltip="备注"
                            aria-label="备注"
                            :aria-expanded="isSubtaskPanelOpen(item, 'note')"
                            @click="toggleSubtaskPanel(item, 'note')"
                          ><span class="icon" v-html="icon('note')"></span></button>
                          <button
                            class="wb-subtask-action"
                            :class="{ active: isSubtaskPanelOpen(item, 'childAdd') }"
                            type="button"
                            data-tooltip="添加子任务"
                            aria-label="添加子任务"
                            :aria-expanded="isSubtaskPanelOpen(item, 'childAdd')"
                            @click="toggleSubtaskPanel(item, 'childAdd')"
                          ><span class="icon" v-html="icon('subtask')"></span></button>
                        </div>

                        <span v-if="item.children.length" class="wb-subtask-child-count">
                          {{ subtaskChildDone(item) }} / {{ item.children.length }}
                        </span>

                        <div
                          class="wb-hold-delete wb-subtask-hold-delete"
                          :class="{
                            'is-holding': subtaskDeletingId === item.id && !subtaskDeleteCrashing,
                            'is-crashing': subtaskDeletingId === item.id && subtaskDeleteCrashing,
                          }"
                          :style="{ '--hold-progress': subtaskDeleteProgress + '%' }"
                        >
                          <span class="wb-hold-progress" aria-hidden="true"></span>
                          <span class="wb-hold-head" aria-hidden="true"></span>
                          <span class="wb-hold-crack" aria-hidden="true"></span>
                          <span class="wb-tear wb-tear--left" aria-hidden="true">
                            <span class="wb-tear__label">删除</span>
                          </span>
                          <span class="wb-tear wb-tear--right" aria-hidden="true">
                            <span class="wb-tear__label">删除</span>
                          </span>
                          <button
                            class="wb-action wb-action--danger"
                            type="button"
                            aria-label="长按删除子任务"
                            title="长按删除子任务"
                            @pointerdown="startSubtaskDelete(item, $event)"
                            @pointerup="endSubtaskDelete"
                            @pointercancel="cancelSubtaskDelete(false)"
                            @lostpointercapture="cancelSubtaskDelete(false)"
                            @keydown="onSubtaskDeleteKeydown(item, $event)"
                            @keyup="onSubtaskDeleteKeyup"
                            @contextmenu.prevent
                          >
                            <span class="wb-action__fill" aria-hidden="true"></span>
                            <span class="wb-action__icon" v-html="icon('close')"></span>
                            <span class="wb-action__label">删除</span>
                          </button>
                          <span
                            v-if="subtaskDeletingId === item.id"
                            class="wb-hold-particles"
                            aria-hidden="true"
                          >
                            <span
                              v-for="particle in subtaskDeleteParticles"
                              :key="particle.id"
                              class="wb-hold-particle"
                              :style="particle.style"
                            ></span>
                          </span>
                        </div>
                      </header>

                      <div v-if="subtaskBodyVisible(item)" class="wb-subtask-body">
                        <div v-if="isSubtaskPanelOpen(item, 'content')" class="wb-subtask-field">
                          <div class="wb-subtask-field-head">
                            <span>任务内容</span>
                            <em>富文本</em>
                          </div>
                          <rich-text-editor
                            compact
                            focus-toolbar
                            :model-value="item.content"
                            placeholder="填写这个子任务的内容、实现细节或验收标准…"
                            @update:model-value="onSubtaskContentChange(item, $event)"
                          />
                        </div>

                        <button
                          v-else-if="subtaskContentPreview(item)"
                          class="wb-subtask-note-preview wb-subtask-content-preview"
                          type="button"
                          aria-label="展开或编辑子任务内容"
                          @click="toggleSubtaskPanel(item, 'content')"
                        >
                          <span class="icon" v-html="icon('file')"></span>
                          <span class="wb-subtask-note-preview-text">{{ subtaskContentPreview(item) }}</span>
                        </button>

                        <button
                          v-if="!isSubtaskPanelOpen(item, 'note') && item.note && item.note.trim()"
                          class="wb-subtask-note-preview"
                          type="button"
                          aria-label="查看或编辑备注"
                          @click="toggleSubtaskPanel(item, 'note')"
                        >
                          <span class="icon" v-html="icon('note')"></span>
                          <span class="wb-subtask-note-preview-text">{{ item.note }}</span>
                        </button>

                        <div v-if="isSubtaskPanelOpen(item, 'note')" class="wb-subtask-note">
                          <span class="wb-subtask-note-head">
                            <b>备注</b>
                            <em>阻塞原因、注意事项…</em>
                          </span>
                          <textarea
                            v-model="item.note"
                            rows="2"
                            maxlength="4000"
                            placeholder="填写阻塞原因、注意事项…"
                            @input="onTaskFieldChange"
                          ></textarea>
                          <span class="wb-subtask-report-flags">
                            <label>
                              <input
                                v-model="item.inReport"
                                type="checkbox"
                                @change="onTaskFieldChange"
                              />
                              <span>计入周报</span>
                            </label>
                            <label :class="{ disabled: item.inReport === false }">
                              <input
                                v-model="item.detailInReport"
                                type="checkbox"
                                :disabled="item.inReport === false"
                                @change="onTaskFieldChange"
                              />
                              <span>显示详细内容</span>
                            </label>
                          </span>
                        </div>

                        <div
                          v-if="item.children.length || isSubtaskPanelOpen(item, 'childAdd')"
                          class="wb-subtask-field"
                        >
                          <div class="wb-subtask-field-head">
                            <span>子任务</span>
                          </div>

                          <div v-if="item.children.length" class="wb-subtask-children">
                            <div
                              v-for="child in item.children"
                              :key="child.id"
                              class="wb-subtask-child"
                              :class="{
                                done: child.done,
                                'is-dragging': subtaskChildDragId === child.id,
                                'is-drop-before':
                                  subtaskChildDropId === child.id && !subtaskChildDropAfter,
                                'is-drop-after':
                                  subtaskChildDropId === child.id && subtaskChildDropAfter,
                              }"
                              @dragover="onSubtaskChildDragOver($event, item, child)"
                              @drop="onSubtaskChildDrop($event, item, child)"
                            >
                              <span
                                class="wb-subtask-child-drag"
                                draggable="true"
                                role="button"
                                tabindex="0"
                                title="拖动排序"
                                aria-label="拖动排序"
                                @dragstart.stop="onSubtaskChildDragStart($event, item, child)"
                                @dragend="onSubtaskChildDragEnd"
                              ></span>
                              <label class="wb-subtask-checkwrap wb-subtask-checkwrap--child">
                                <input
                                  :id="'subtask-child-check-' + item.id + '-' + child.id"
                                  type="checkbox"
                                  :checked="child.done"
                                  :aria-label="'子任务的子任务：' + child.title"
                                  @change="toggleSubtaskChild(item, child)"
                                />
                                <span class="wb-check-visual" aria-hidden="true"></span>
                                <span class="wb-subtask-spark" aria-hidden="true"></span>
                              </label>
                              <input
                                class="wb-subtask-child-input"
                                v-model="child.title"
                                maxlength="500"
                                aria-label="子任务的子任务内容"
                                placeholder="输入子任务的子任务内容"
                                @input="onTaskFieldChange"
                              />
                              <subtask-status-selector
                                class="wb-subtask-status-tags mi-subtask-status--child"
                                :model-value="child.status || (child.done ? 'done' : 'todo')"
                                @select="onSubtaskChildStatusChange(item, child, $event)"
                              />
                              <button
                                class="wb-subtask-remove"
                                type="button"
                                aria-label="删除子任务的子任务"
                                @click="removeSubtaskChild(item, child.id)"
                              >×</button>
                            </div>
                          </div>

                          <form
                            v-if="isSubtaskPanelOpen(item, 'childAdd')"
                            class="wb-subtask-child-add"
                            @submit.prevent="addSubtaskChild(item)"
                          >
                            <input
                              :value="subtaskChildDraft[item.id] || ''"
                              maxlength="500"
                              placeholder="添加子任务的子任务"
                              aria-label="添加子任务的子任务"
                              @input="subtaskChildDraft[item.id] = $event.target.value"
                            />
                            <button type="submit">+ 添加</button>
                          </form>
                        </div>
                      </div>
                    </article>
                  </div>
                  <p v-else class="wb-card-hint">把任务拆成几个可执行的小步骤。</p>
                </section>

                <section class="wb-task-card wb-remark-card">
                  <header class="wb-task-card-head">
                    <h2>备注 / 问题记录</h2>
                    <span>富文本</span>
                  </header>
                  <rich-text-editor
                    :model-value="taskDraft.remarks"
                    placeholder="记录备注、问题背景、阻塞原因或处理结论…"
                    @update:model-value="onTaskRemarksChange"
                  />
                </section>

                <p v-if="taskPageError" class="wb-error wb-task-error">{{ taskPageError }}</p>
              </div>

              <aside class="wb-task-side">
                <section class="wb-task-card">
                  <header class="wb-task-card-head">
                    <h2>状态 · 优先级</h2>
                  </header>
                  <div class="wb-status-pills">
                    <button
                      v-for="column in visibleColumns"
                      :key="column.id"
                      type="button"
                      :class="{ active: taskDraft.columnId === column.id }"
                      :style="{ '--col-accent': accentFor(column) }"
                      @click="setTaskStatus(column.id)"
                    ><i></i>{{ column.title }}</button>
                  </div>

                  <h3 class="wb-task-side-label">优先级</h3>
                  <priority-selector
                    :model-value="taskDraft.priority"
                    @select="setTaskPriority"
                  />

                  <label class="wb-workhours-field">
                    <span>折合工时</span>
                    <input
                      type="number"
                      min="0"
                      step="0.1"
                      :value="taskDraft.workHours == null ? '' : taskDraft.workHours"
                      placeholder="自动计算"
                      @input="onWorkHoursInput"
                    />
                    <em>小时</em>
                  </label>
                </section>

                <section class="wb-task-card">
                  <header class="wb-task-card-head">
                    <h2>截止日期</h2>
                  </header>
                  <template v-if="antdReady">
                    <a-config-provider :locale="antdLocale" :theme="antdTheme">
                      <a-date-picker
                        v-model:value="dueDayjs"
                        class="wb-antd-date"
                        format="YYYY-MM-DD"
                        placeholder="请选择日期"
                        aria-label="截止日期"
                        :allow-clear="true"
                        :get-popup-container="getAntdPopupContainer"
                      />
                    </a-config-provider>
                  </template>
                  <input
                    v-else
                    class="wb-task-date"
                    type="date"
                    v-model="taskDraft.due"
                    @input="onTaskFieldChange"
                  />
                  <label v-if="taskDraft.due" class="wb-task-time-row">
                    <span class="wb-task-time-label">时间</span>
                    <input
                      class="wb-task-date wb-task-time"
                      type="time"
                      v-model="taskDraft.dueTime"
                      @input="onTaskFieldChange"
                    />
                    <button
                      v-if="taskDraft.dueTime"
                      type="button"
                      class="wb-date-clear"
                      @click="clearTaskTime"
                    >清除</button>
                  </label>
                  <div class="wb-date-quick">
                    <button type="button" @click="setTaskDue(0)">今天</button>
                    <button type="button" @click="setTaskDue(1)">明天</button>
                    <button type="button" @click="setTaskDue('nextMonday')">下周一</button>
                    <button v-if="taskDraft.due" type="button" class="clear" @click="clearTaskDue">清除</button>
                  </div>
                </section>

                <section class="wb-task-card wb-task-tags-card">
                  <header class="wb-task-card-head">
                    <h2>任务标签</h2>
                    <span>{{ taskDraft.tags.length }} 个</span>
                  </header>
                  <div class="wb-tag-picker" aria-label="任务标签">
                    <button
                      v-for="tag in board.tags"
                      :key="tag.id"
                      class="wb-tag-chip"
                      :class="{ active: taskDraft.tags.includes(tag.id) }"
                      :style="{ '--tag-accent': tagAccent(tag) }"
                      type="button"
                      :aria-pressed="taskDraft.tags.includes(tag.id)"
                      :title="'切换标签「' + tag.title + '」'"
                      @click="toggleTaskTag(tag.id)"
                    >
                      <i></i>{{ tag.title }}
                    </button>
                  </div>
                  <p v-if="!board.tags.length" class="wb-card-hint">还没有可用标签。</p>
                </section>

                <section class="wb-task-card">
                  <header class="wb-task-card-head">
                    <h2>前置任务</h2>
                    <button
                      class="wb-predecessor-add wb-add-orb"
                      :class="{ 'is-springing': springingAction === 'predecessor' }"
                      type="button"
                      aria-label="关联前置任务"
                      title="关联前置任务"
                      @click="springTap('predecessor'); openPredecessorModal()"
                    >
                      <span class="icon" aria-hidden="true" v-html="icon('plus')"></span>
                    </button>
                  </header>

                  <div v-if="taskPredecessors.length" class="wb-predecessor-list">
                    <div
                      v-for="task in taskPredecessors"
                      :key="task.id"
                      class="wb-predecessor-chip"
                      :style="{ '--col-accent': accentForColumn(task.columnId) }"
                    >
                      <i></i>
                      <span>{{ task.title }}</span>
                      <button
                        type="button"
                        aria-label="移除前置任务"
                        @click="removePredecessor(task.id)"
                      >×</button>
                    </div>
                  </div>
                  <p v-else class="wb-card-hint">暂无前置任务。</p>
                </section>

                <section class="wb-task-card wb-task-info">
                  <header class="wb-task-card-head">
                    <h2>任务信息</h2>
                  </header>
                  <dl>
                    <div><dt>创建时间</dt><dd>{{ formatTime(taskDraft.createdAt) }}</dd></div>
                    <div><dt>更新时间</dt><dd>{{ formatTime(taskDraft.updatedAt) }}</dd></div>
                    <div v-if="taskDraft.id"><dt>任务 ID</dt><dd class="wb-task-id">{{ taskDraft.id }}</dd></div>
                  </dl>
                </section>
              </aside>
            </div>
          </div>
        </main>

        <main v-else-if="view === 'all-tasks'" class="wb-main wb-all-view">
          <header class="wb-pagebar wb-all-head">
            <button class="wb-back" type="button" @click="switchView('board')">
              <span class="icon" v-html="icon('arrowLeft')"></span>
              返回看板
            </button>
            <div class="wb-page-title">
              <span class="wb-eyebrow">ALL TASKS</span>
              <div class="wb-title-line">
                <h1>全部任务</h1>
                <span class="wb-page-hint">共 {{ allTaskRows.length }} 个任务 · 含历史</span>
              </div>
            </div>
            <label class="wb-all-search">
              <span class="icon" aria-hidden="true" v-html="icon('search')"></span>
              <input
                v-model="allQuery"
                type="search"
                placeholder="模糊搜索任务、状态或标签"
                aria-label="模糊搜索全部任务"
              />
              <button
                v-if="allQuery"
                type="button"
                aria-label="清除搜索"
                @click="allQuery = ''"
              ><span class="icon" v-html="icon('close')"></span></button>
            </label>
          </header>

          <section class="wb-all-table-wrap" aria-label="全部任务列表">
            <table class="wb-all-table">
              <thead>
                <tr>
                  <th scope="col">任务</th>
                  <th scope="col">状态</th>
                  <th scope="col">优先级</th>
                  <th scope="col">截止日期</th>
                  <th
                    scope="col"
                    :aria-sort="allSortKey === 'createdAt' ? (allSortDir === 'asc' ? 'ascending' : 'descending') : 'none'"
                  >
                    <button
                      class="wb-all-sort"
                      :class="{ active: allSortKey === 'createdAt' }"
                      type="button"
                      @click="toggleAllSort('createdAt')"
                    >
                      创建时间
                      <span
                        v-if="allSortKey === 'createdAt'"
                        class="icon"
                        v-html="icon(allSortDir === 'asc' ? 'chevronUp' : 'chevronDown')"
                      ></span>
                    </button>
                  </th>
                  <th
                    scope="col"
                    :aria-sort="allSortKey === 'updatedAt' ? (allSortDir === 'asc' ? 'ascending' : 'descending') : 'none'"
                  >
                    <button
                      class="wb-all-sort"
                      :class="{ active: allSortKey === 'updatedAt' }"
                      type="button"
                      @click="toggleAllSort('updatedAt')"
                    >
                      更新时间
                      <span
                        v-if="allSortKey === 'updatedAt'"
                        class="icon"
                        v-html="icon(allSortDir === 'asc' ? 'chevronUp' : 'chevronDown')"
                      ></span>
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody v-if="allTaskRows.length">
                <tr
                  v-for="task in allTaskRows"
                  :key="task.id"
                  tabindex="0"
                  @click="openTaskPage(task, task.columnId, 'all-tasks')"
                  @keydown.enter.prevent="openTaskPage(task, task.columnId, 'all-tasks')"
                >
                  <td><span class="wb-all-task-title">{{ task.title }}</span></td>
                  <td>
                    <span
                      class="wb-all-status"
                      :class="{ 'is-achieved': task.finalizedAt }"
                      :style="{
                        '--col-accent': task.finalizedAt
                          ? '#c08a2e'
                          : accentForColumn(task.columnId),
                      }"
                    ><i></i>{{ task.finalizedAt ? '大功告成' : columnTitle(task.columnId) }}</span>
                  </td>
                  <td><span class="wb-all-priority" :class="task.priority">{{ priorityLabel(task.priority) }}</span></td>
                  <td>
                    <span class="wb-all-due" :class="{ overdue: isOverdue(task) }">
                      {{ task.due ? formatDue(task.due, task.dueTime) : '—' }}
                    </span>
                  </td>
                  <td><time>{{ formatTableTime(task.createdAt) }}</time></td>
                  <td><time>{{ formatTableTime(task.updatedAt) }}</time></td>
                </tr>
              </tbody>
              <tbody v-else>
                <tr>
                  <td colspan="6">
                    <div class="wb-all-empty">
                      {{ allQuery ? '没有匹配的任务。' : '暂无任务。' }}
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </section>
        </main>

        <bi-board
          v-else-if="view === 'bi'"
          :tasks="board.tasks"
          :columns="board.columns"
          @open-task="openTaskFromBi"
          @open-board="switchView('board')"
        />

        <main v-else-if="view === 'recycle'" class="wb-main wb-recycle-view">
          <header class="wb-pagebar wb-recycle-head">
            <button class="wb-back" type="button" @click="switchView('board')">
              <span class="icon" v-html="icon('arrowLeft')"></span>
              返回看板
            </button>
            <div class="wb-page-title">
              <span class="wb-eyebrow">RECYCLE BIN</span>
              <div class="wb-title-line">
                <h1>回收站</h1>
                <span class="wb-page-hint">{{ deletedTasks.length }} 个已删除任务</span>
              </div>
            </div>
          </header>

          <div class="wb-recycle-layout">
            <div class="wb-recycle-list">
              <div v-if="!deletedTasks.length" class="wb-recycle-empty">
                <span class="wb-recycle-empty-icon" v-html="icon('trash')"></span>
                <b>回收站是空的</b>
                <p>从任务页删除的任务会保留在这里，可在此彻底删除。</p>
                <button class="wb-btn ghost" type="button" @click="switchView('board')">返回看板</button>
              </div>

              <div
                v-else-if="!availableDeletedTasks.length"
                class="wb-recycle-empty wb-recycle-empty--compact"
              >
                <span class="wb-recycle-empty-icon" v-html="icon('bolt')"></span>
                <b>全部卡片已装入发射区</b>
                <p>拉动弹弓发射，或在右侧退回卡片。</p>
              </div>

              <div v-else class="wb-recycle-grid" aria-label="已删除任务">
                <div
                  v-for="(column, columnIndex) in recycleColumns"
                  :key="'recycle-column-' + columnIndex"
                  class="wb-recycle-column"
                >
                  <article
                    v-for="task in column"
                    :key="task.id"
                    class="wb-recycle-card"
                    draggable="true"
                    @dragstart="onRecycleDragStart(task, $event)"
                  >
                    <header>
                      <h2>{{ task.title || '未命名任务' }}</h2>
                      <span class="wb-priority" :class="task.priority">{{ priorityLabel(task.priority) }}</span>
                    </header>
                    <p v-if="notePreview(task.note)" class="wb-recycle-note">{{ notePreview(task.note) }}</p>
                    <div class="wb-recycle-meta">
                      <span class="wb-all-status" :style="{ '--col-accent': accentForColumn(task.columnId) }">
                        <i></i>{{ columnTitle(task.columnId) }}
                      </span>
                      <span>{{ (task.subtasks || []).length }} 个子任务</span>
                      <span>{{ formatTime(task.deletedAt) }} 删除</span>
                    </div>
                    <div v-if="task.tags && task.tags.length" class="wb-recycle-tags">
                      <span v-for="tagId in task.tags" :key="tagId">{{ tagTitle(tagId) }}</span>
                    </div>
                    <footer>
                      <span>拖到右侧发射</span>
                      <div class="wb-recycle-card-actions">
                        <button class="wb-btn ghost" type="button" @click="restoreDeletedTask(task)">恢复</button>
                        <button class="wb-btn danger" type="button" @click="askPurgeTask(task)">彻底删除</button>
                      </div>
                    </footer>
                  </article>
                </div>
              </div>
            </div>

            <section
              ref="slingStage"
              class="wb-sling-panel"
              :class="{ over: sling.over, armed: sling.queue.length }"
              aria-label="Slingshot 任务发射区"
              @dragenter.prevent="onSlingDragOver"
              @dragover.prevent="onSlingDragOver"
              @dragleave="onSlingDragLeave"
              @drop.prevent="onSlingDrop"
            >
              <div class="wb-sling-head">
                <span class="wb-sling-eyebrow">SLINGSHOT</span>
                <span>{{ sling.queue.length }} 枚装填</span>
              </div>

              <span
                v-if="slingActiveTask && !sling.flying"
                class="wb-sling-arrow"
                :class="{ charging: sling.dragging }"
                :style="slingArrowStyle"
                aria-hidden="true"
              >
                <span class="icon" v-html="icon('arrowUp')"></span>
              </span>

              <div class="wb-sling-copy">
                <b>Launch to erase</b>
                <span>拖入卡片，向后拉动后松手发射</span>
              </div>

              <div v-if="!sling.queue.length" class="wb-sling-empty">
                <span class="wb-sling-empty-icon" v-html="icon('bolt')"></span>
                <b>把任务卡片拖到这里</b>
                <span>装填后可连续发射多枚</span>
              </div>

              <template v-else>
                <span v-if="sling.queue.length > 1" class="wb-sling-queue">
                  {{ sling.queue.length }} 枚排队 · 逐枚发射
                </span>

                <article
                  v-for="(task, index) in slingStackTasks"
                  :key="'sling-stack-' + task.id"
                  class="wb-sling-card wb-sling-card--stack"
                  :style="slingStackStyle(index)"
                  aria-hidden="true"
                >
                  <div class="wb-sling-card-body">
                    <h2>{{ task.title || '任务' }}</h2>
                  </div>
                </article>

                <article
                  class="wb-sling-card"
                  :class="{ 'is-charging': sling.dragging, 'is-flying': sling.flying }"
                  :style="slingCardStyle"
                  @pointerdown="startSlingDrag"
                >
                  <div class="wb-sling-card-body">
                    <h2>{{ slingActiveTask ? slingActiveTask.title : '任务' }}</h2>
                  </div>
                </article>

                <button
                  class="wb-sling-cancel"
                  type="button"
                  :disabled="sling.flying"
                  @click="cancelSlingAll"
                >退回全部</button>
              </template>

              <p class="wb-sling-foot">发射动画结束后物理删除，中断则保留</p>
            </section>
          </div>
        </main>

        <main v-else class="wb-main wb-settings-view">
          <header class="wb-settings-head">
            <button class="wb-back" type="button" @click="switchView('board')">
              <span class="icon" v-html="icon('arrowLeft')"></span>
              返回看板
            </button>
            <div class="wb-page-title">
              <span class="wb-eyebrow">WORKBENCH</span>
              <h1>工作台设置</h1>
            </div>
            <span v-if="saveError" class="wb-save error">{{ saveError }}</span>
          </header>

          <div class="wb-settings-content">
            <div class="wb-settings-shell">
              <nav class="wb-settings-menu" aria-label="工作台设置目录">
                <span class="wb-eyebrow">SETTINGS</span>
                <button
                  v-for="section in settingsSections"
                  :key="section.id"
                  type="button"
                  :class="{ active: settingsSection === section.id }"
                  :aria-pressed="settingsSection === section.id"
                  :style="{ '--menu-accent': section.accent }"
                  @click="settingsSection = section.id"
                >
                  <i></i>
                  <span>
                    <b>{{ section.label }}</b>
                    <small>{{ section.note }}</small>
                  </span>
                </button>
              </nav>

              <div class="wb-settings-panes">
            <section v-show="settingsSection === 'appearance'" class="wb-settings-panel wb-appearance-panel">
              <header class="wb-settings-panel-head">
                <div>
                  <span class="wb-eyebrow">APPEARANCE</span>
                  <h2>外观</h2>
                </div>
                <span class="wb-panel-meta">仅影响工作台</span>
              </header>

              <div class="wb-appearance-body">
                <div class="wb-appearance-row">
                  <div class="wb-appearance-copy">
                    <b>外观模式</b>
                    <span>白昼、黑夜，或跟随系统自动切换</span>
                  </div>
                  <div class="wb-appearance-modes" role="radiogroup" aria-label="外观模式">
                    <button
                      v-for="mode in appearanceModes"
                      :key="mode.id"
                      type="button"
                      role="radio"
                      :aria-checked="appearance.mode === mode.id"
                      :class="{ active: appearance.mode === mode.id }"
                      @click="setAppearanceMode(mode.id)"
                    ><i></i>{{ mode.label }}</button>
                  </div>
                </div>

                <div class="wb-appearance-row wb-appearance-row--background">
                  <div class="wb-appearance-copy">
                    <b>背景颜色</b>
                    <span>柔和渐变或自定义纯色，只改变工作台底色</span>
                  </div>
                  <div class="wb-bg-grid" role="radiogroup" aria-label="背景颜色">
                    <button
                      v-for="preset in backgroundPresets"
                      :key="preset.id"
                      class="wb-bg-option"
                      type="button"
                      role="radio"
                      :aria-checked="appearance.background === preset.id"
                      :class="{ active: appearance.background === preset.id }"
                      @click="setAppearanceBackground(preset.id)"
                    >
                      <span class="wb-bg-preview" :style="preset.style"></span>
                      <span class="wb-bg-meta">
                        <b>{{ preset.label }}</b>
                        <small>{{ preset.note }}</small>
                      </span>
                      <span class="wb-choice-dot" aria-hidden="true"></span>
                    </button>
                    <button
                      class="wb-bg-option"
                      type="button"
                      role="radio"
                      :aria-checked="appearance.background === 'solid'"
                      :class="{ active: appearance.background === 'solid' }"
                      @click="setAppearanceBackground('solid')"
                    >
                      <span class="wb-bg-preview" :style="{ background: appearance.solid }"></span>
                      <span class="wb-bg-meta">
                        <b>纯色</b>
                        <small>{{ appearance.solid.toUpperCase() }}</small>
                      </span>
                      <span class="wb-choice-dot" aria-hidden="true"></span>
                    </button>
                  </div>
                </div>

                <div class="wb-solid-row">
                  <span class="wb-solid-label">纯色调整</span>
                  <div class="wb-solid-swatches" aria-label="常用纯色">
                    <button
                      v-for="color in solidSwatches"
                      :key="color"
                      type="button"
                      class="wb-solid-swatch"
                      :class="{ active: appearance.solid.toLowerCase() === color.toLowerCase() }"
                      :style="{ background: color }"
                      :aria-label="'使用背景色 ' + color"
                      @click="setSolidColor(color)"
                    ></button>
                  </div>
                  <label class="wb-color-picker">
                    <span class="wb-color-preview" :style="{ background: appearance.solid }"></span>
                    <span>{{ appearance.solid.toUpperCase() }}</span>
                    <input
                      type="color"
                      :value="appearance.solid"
                      aria-label="自选背景颜色"
                      @input="onSolidColorInput"
                      @change="onSolidColorChange"
                    />
                  </label>
                </div>
              </div>
            </section>

            <section v-show="settingsSection === 'tags'" class="wb-settings-panel wb-tags-settings-panel">
              <header class="wb-settings-panel-head">
                <div>
                  <span class="wb-eyebrow">TAGS</span>
                  <h2>任务标签</h2>
                </div>
                <span class="wb-panel-meta">{{ board.tags.length }} 个</span>
              </header>

              <div class="wb-tags-settings-body">
                <div class="wb-tag-settings-list">
                  <div
                    v-for="tag in board.tags"
                    :key="tag.id"
                    class="wb-tag-setting"
                    :style="{ '--tag-accent': tagAccent(tag) }"
                  >
                    <i></i>
                    <span>{{ tag.title }}</span>
                    <em>{{ isBuiltinTag(tag) ? '默认' : '自定义' }}</em>
                    <button
                      v-if="!isBuiltinTag(tag)"
                      class="wb-tag-setting-remove"
                      type="button"
                      :aria-label="'删除标签 ' + tag.title"
                      @click="removeTag(tag)"
                    >×</button>
                  </div>
                </div>

                <form class="wb-tag-add" @submit.prevent="addTag">
                  <input
                    v-model="newTagTitle"
                    maxlength="20"
                    placeholder="添加自定义标签"
                    aria-label="添加自定义标签"
                    @input="tagError = ''"
                  />
                  <button type="submit">+ 添加</button>
                </form>
                <p class="wb-hint wb-tag-hint">默认标签不可删除，自定义标签会提供给所有任务选择。</p>
                <p v-if="tagError" class="wb-error">{{ tagError }}</p>
              </div>
            </section>

            <section v-show="settingsSection === 'note'" class="wb-settings-panel wb-note-settings-panel">
              <header class="wb-settings-panel-head">
                <div>
                  <span class="wb-eyebrow">STICKY NOTE</span>
                  <h2>便签</h2>
                </div>
                <span class="wb-panel-meta">{{ note.pinnedIds.length }} 个固定任务 · {{ note.open ? '已打开' : '未打开' }}</span>
              </header>

              <div class="wb-note-settings-body">
                <div class="wb-note-preview-col">
                  <div
                    class="wb-note-preview note-skin"
                    :data-skin="note.settings.skin"
                    :style="{ '--note-opacity': note.settings.opacity }"
                    aria-hidden="true"
                  >
                    <header class="wb-note-preview-head">
                      <span class="wb-note-preview-orb"></span>
                      <b>便签</b>
                      <em>固定中</em>
                    </header>
                    <div class="wb-note-preview-body">
                      <div class="wb-note-preview-card">
                        <span class="wb-note-preview-chip"><i></i>进行中</span>
                        <span class="wb-note-preview-title">整理本周任务清单</span>
                        <span class="wb-note-preview-line">便签卡片只展示标题和一行内容，多余部分自动省略…</span>
                        <span class="wb-note-preview-sub"><i></i>核对设计稿</span>
                        <span class="wb-note-preview-sub"><i></i>补充接口文档</span>
                      </div>
                      <div class="wb-note-preview-card">
                        <span class="wb-note-preview-chip chip-todo"><i></i>待办</span>
                        <span class="wb-note-preview-title">发布前检查安装包与声明文件</span>
                        <span class="wb-note-preview-line">确认 NSIS 安装包、使用声明与版本号。</span>
                      </div>
                    </div>
                    <footer class="wb-note-preview-foot">
                      <span>右键任务可固定</span>
                      <b>工作台</b>
                    </footer>
                  </div>

                  <p class="wb-hint wb-note-preview-hint">右键任务卡片或点卡片右上角书签，就能把任务固定到便签；看板标题旁的「便签」按钮可随时打开。</p>

                  <div class="wb-note-actions">
                    <button class="wb-btn ghost" type="button" @click="openNoteWindow">打开便签窗口</button>
                    <span class="wb-note-open-state" :class="{ open: note.open }">
                      <i></i>{{ note.open ? '便签已打开' : '便签未打开' }}
                    </span>
                  </div>
                </div>

                <div class="wb-note-controls">
                  <div class="wb-note-row wb-note-row--size">
                    <div class="wb-note-copy">
                      <b>尺寸</b>
                      <span>拖动滑杆即时调整便签窗口</span>
                    </div>
                    <div class="wb-note-size-cell">
                      <div class="wb-note-sliders">
                        <label class="wb-note-slider">
                          <span>宽</span>
                          <input
                            type="range"
                            min="260"
                            max="620"
                            step="4"
                            :value="note.settings.width"
                            aria-label="便签宽度"
                            @input="onNoteSizeInput('width', $event)"
                            @change="onNoteSizeCommit('width', $event)"
                          />
                          <em>{{ note.settings.width }}px</em>
                        </label>
                        <label class="wb-note-slider">
                          <span>高</span>
                          <input
                            type="range"
                            min="320"
                            max="900"
                            step="4"
                            :value="note.settings.height"
                            aria-label="便签高度"
                            @input="onNoteSizeInput('height', $event)"
                            @change="onNoteSizeCommit('height', $event)"
                          />
                          <em>{{ note.settings.height }}px</em>
                        </label>
                      </div>

                      <div class="wb-note-presets">
                        <button
                          v-for="preset in noteSizePresets"
                          :key="preset.id"
                          class="wb-note-preset"
                          type="button"
                          :class="{ active: note.settings.width === preset.width && note.settings.height === preset.height }"
                          @click="applyNoteSizePreset(preset)"
                        >
                          <b>{{ preset.label }}</b>
                          <small>{{ preset.width }} × {{ preset.height }}</small>
                        </button>
                      </div>
                    </div>
                  </div>

                  <div class="wb-note-row">
                    <div class="wb-note-copy">
                      <b>透明度</b>
                      <span>越低越通透，40% 为可读下限</span>
                    </div>
                    <div class="wb-note-sliders">
                      <label class="wb-note-slider">
                        <span>不透明度</span>
                        <input
                          type="range"
                          min="40"
                          max="100"
                          step="1"
                          :value="Math.round(note.settings.opacity * 100)"
                          aria-label="便签不透明度"
                          @input="onNoteOpacityInput($event)"
                          @change="onNoteOpacityCommit($event)"
                        />
                        <em>{{ Math.round(note.settings.opacity * 100) }}%</em>
                      </label>
                    </div>
                  </div>

                  <div class="wb-note-row wb-note-row--skins">
                    <div class="wb-note-copy">
                      <b>外观皮肤</b>
                      <span>默认液态玻璃，可随时切换</span>
                    </div>
                    <div class="wb-note-skins" role="radiogroup" aria-label="便签外观皮肤">
                      <button
                        v-for="skin in noteSkins"
                        :key="skin.id"
                        class="wb-note-skin"
                        type="button"
                        role="radio"
                        :aria-checked="note.settings.skin === skin.id"
                        :class="{ active: note.settings.skin === skin.id }"
                        @click="setNoteSkin(skin.id)"
                      >
                        <span class="wb-note-skin-swatch note-skin" :data-skin="skin.id"></span>
                        <span class="wb-note-skin-meta">
                          <b>{{ skin.label }}</b>
                          <small>{{ skin.note }}</small>
                        </span>
                        <span class="wb-choice-dot" aria-hidden="true"></span>
                      </button>
                    </div>
                  </div>

                  <div class="wb-note-row">
                    <div class="wb-note-copy">
                      <b>窗口行为</b>
                      <span>与便签右上角按钮保持同步</span>
                    </div>
                    <div class="wb-note-switches">
                      <label class="wb-note-switch">
                        <input
                          class="mi-toggle mi-toggle--sm"
                          type="checkbox"
                          role="switch"
                          :checked="note.settings.alwaysOnTop"
                          @change="setNoteFlag('alwaysOnTop', $event.target.checked)"
                        />
                        <span>窗口置顶</span>
                      </label>
                      <label class="wb-note-switch">
                        <input
                          class="mi-toggle mi-toggle--sm"
                          type="checkbox"
                          role="switch"
                          :checked="note.settings.clickThrough"
                          @change="setNoteFlag('clickThrough', $event.target.checked)"
                        />
                        <span>鼠标穿透</span>
                      </label>
                      <label class="wb-note-switch">
                        <input
                          class="mi-toggle mi-toggle--sm"
                          type="checkbox"
                          role="switch"
                          :checked="note.settings.collapsed"
                          @change="setNoteFlag('collapsed', $event.target.checked)"
                        />
                        <span>收起列表</span>
                      </label>
                    </div>
                  </div>

                  <p class="wb-hint wb-note-hint">
                    开启鼠标穿透后，把鼠标移到便签右上角的按钮区域即可恢复操作；也可以在系统托盘的「便签」菜单里关闭。
                  </p>
                </div>
              </div>
            </section>

            <div v-show="settingsSection === 'status'" class="wb-settings-layout">
            <aside class="wb-settings-aside">
              <span class="wb-eyebrow">快速模板</span>
              <button
                v-for="preset in presets"
                :key="preset.id"
                class="wb-template"
                type="button"
                @click="applyPreset(preset.id)"
              >
                <span class="wb-template-title">{{ preset.title }}</span>
                <span class="wb-template-desc">{{ preset.description }}</span>
              </button>
              <p class="wb-hint">「待办」为固定看板，不可隐藏；最多同时显示 7 个看板。隐藏状态中的任务会移到「待办」。</p>
            </aside>

            <section class="wb-settings-panel">
              <header class="wb-settings-panel-head">
                <div>
                  <span class="wb-eyebrow">STATUS MODULES</span>
                  <h2>状态模块</h2>
                </div>
                <span class="wb-panel-meta">{{ visibleColumns.length }} / 7 个看板 · {{ board.columns.length }} 个状态</span>
              </header>

              <div class="wb-flow-preview">
                <div class="wb-flow-meta">
                  <span class="wb-eyebrow">CURRENT FLOW</span>
                  <span>{{ visibleColumns.length }} / 7 个任务区</span>
                </div>
                <div class="wb-flow-track">
                  <template v-for="(column, index) in visibleColumns" :key="column.id">
                    <span
                      class="wb-flow-node"
                      :style="{ '--col-accent': accentFor(column) }"
                    ><i></i>{{ column.title }}</span>
                    <span
                      v-if="index < visibleColumns.length - 1"
                      class="wb-flow-link"
                      aria-hidden="true"
                    ></span>
                  </template>
                </div>
              </div>

              <div class="wb-col-list">
                <div
                  v-for="(column, index) in board.columns"
                  :key="column.id"
                  class="wb-col-row"
                  :class="{ disabled: !column.enabled }"
                  :style="{ '--col-accent': accentFor(column) }"
                >
                  <div class="wb-col-main">
                    <span class="wb-col-dot"></span>
                    <input
                      class="wb-col-name"
                      :value="column.title"
                      maxlength="24"
                      :disabled="column.id === 'todo'"
                      :title="column.id === 'todo' ? '「待办」为固定看板，不能改名' : ''"
                      aria-label="状态名称"
                      @change="renameColumn(column, $event)"
                      @keydown.enter.prevent="$event.target.blur()"
                    />
                    <input
                      class="mi-toggle mi-toggle--sm"
                      type="checkbox"
                      role="switch"
                      :checked="column.enabled"
                      :aria-checked="column.enabled"
                      :aria-label="'显示或隐藏状态 ' + column.title"
                      :disabled="columnToggleDisabled(column)"
                      :title="columnToggleTitle(column)"
                      @change="toggleColumn(column, $event)"
                    />
                    <button
                      v-if="!isBuiltin(column.id)"
                      class="wb-row-delete"
                      type="button"
                      aria-label="删除自定义状态"
                      :disabled="column.enabled && visibleColumns.length <= 1"
                      @click="deleteColumn(column)"
                    ><span class="icon" v-html="icon('trash')"></span></button>
                    <span v-else class="wb-row-spacer" aria-hidden="true"></span>
                  </div>

                  <div class="wb-col-sub">
                    <span class="wb-col-tag">{{ isBuiltin(column.id) ? '内置' : '自定义' }}</span>
                    <span class="wb-col-tasks">{{ columnTaskCount(column) }} 个任务</span>
                    <div class="wb-col-order">
                      <button
                        type="button"
                        aria-label="上移"
                        :disabled="index === 0"
                        @click="moveColumn(column, -1)"
                      ><span class="icon" v-html="icon('chevronUp')"></span></button>
                      <button
                        type="button"
                        aria-label="下移"
                        :disabled="index === board.columns.length - 1"
                        @click="moveColumn(column, 1)"
                      ><span class="icon" v-html="icon('chevronDown')"></span></button>
                    </div>
                  </div>
                </div>
              </div>

              <div class="wb-add-status">
                <input
                  v-model="newColumnTitle"
                  maxlength="24"
                  placeholder="新增自定义状态，如「等待反馈」"
                  @keydown.enter.prevent="addColumn"
                  @input="customError = ''"
                />
                <button class="wb-btn ghost" type="button" @click="addColumn">添加状态</button>
              </div>
              <p v-if="customError" class="wb-error">{{ customError }}</p>
              <p v-if="settingsNotice" class="wb-notice">{{ settingsNotice }}</p>
            </section>
            </div>
              </div>
            </div>
          </div>
        </main>

        <div
          v-if="quickOpen"
          class="wb-quick-layer"
          @click.self="closeQuickCreate()"
          @keydown.esc.stop.prevent="closeQuickCreate()"
        >
          <form
            class="wb-quick"
            role="dialog"
            aria-modal="true"
            aria-labelledby="wb-quick-title"
            @submit.prevent="createQuickTask"
          >
            <header class="wb-quick-head">
              <div>
                <span class="wb-eyebrow">QUICK CREATE</span>
                <h2 id="wb-quick-title">快速创建任务</h2>
              </div>
              <button
                class="wb-quick-close"
                type="button"
                aria-label="关闭"
                :disabled="quickSaving"
                @click="closeQuickCreate()"
              >
                <span class="icon" v-html="icon('close')"></span>
              </button>
            </header>

            <label class="wb-quick-field">
              <span>标题</span>
              <input
                ref="quickTitleInput"
                v-model="quickDraft.title"
                maxlength="200"
                autocomplete="off"
                placeholder="给任务起个名字"
                :disabled="quickSaving"
                @input="quickError = ''"
              />
            </label>

            <label class="wb-quick-field">
              <span>任务内容</span>
              <textarea
                v-model="quickDraft.note"
                maxlength="4000"
                rows="4"
                placeholder="补充上下文、验收标准或下一步…"
                :disabled="quickSaving"
              ></textarea>
            </label>

            <div class="wb-quick-field">
              <span>状态</span>
              <div class="wb-status-pills">
                <button
                  v-for="column in visibleColumns"
                  :key="column.id"
                  type="button"
                  :class="{ active: quickDraft.columnId === column.id }"
                  :style="{ '--col-accent': accentFor(column) }"
                  :disabled="quickSaving"
                  @click="quickDraft.columnId = column.id"
                ><i></i>{{ column.title }}</button>
              </div>
            </div>

            <p v-if="quickError" class="wb-error wb-quick-error">{{ quickError }}</p>

            <footer class="wb-quick-foot">
              <span class="wb-quick-hint">标题与状态必填 · 其余信息可在任务页补充</span>
              <button class="wb-btn ghost" type="button" :disabled="quickSaving" @click="closeQuickCreate()">
                取消
              </button>
              <button class="wb-primary wb-quick-submit" type="submit" :disabled="quickSaving">
                {{ quickSaving ? '创建中…' : '创建任务' }}
              </button>
            </footer>
          </form>
        </div>

        <command-palette
          v-if="predecessorOpen"
          mode="multiple"
          show-all
          :items="predecessorPaletteItems"
          :selected-ids="predecessorSelection"
          placeholder="搜索并勾选前置任务…"
          aria-label="关联前置任务"
          empty-text="没有匹配的任务"
          confirm-label="保存关联"
          @toggle="togglePredecessor"
          @confirm="confirmPredecessors"
          @close="closePredecessorModal"
        />

        <div v-if="ask.open" class="wb-confirm-layer">
          <div class="wb-confirm" role="alertdialog" aria-modal="true">
            <h3>{{ ask.title }}</h3>
            <p>{{ ask.message }}</p>
            <div class="wb-confirm-actions">
              <button class="wb-btn ghost" type="button" @click="cancelAsk">取消</button>
              <button class="wb-btn danger" type="button" @click="confirmAsk">{{ ask.confirmText }}</button>
            </div>
          </div>
        </div>

        <Teleport to="body">
          <section
            v-if="subtaskMenu.open"
            class="wb-subtask-menu"
            :style="{ left: subtaskMenu.x + 'px', top: subtaskMenu.y + 'px' }"
            role="menu"
            aria-label="子任务操作"
            @pointerdown.stop
          >
            <button type="button" role="menuitem" @click="convertSubtaskFromMenu">
              <span class="icon" v-html="icon('barsArrowDown')"></span>
              <span>创建成任务（待办）</span>
            </button>
          </section>
        </Teleport>

        <command-palette
          v-if="paletteOpen"
          :items="paletteItems"
          @close="paletteOpen = false"
          @select="onPaletteSelect"
        />

        <weekly-report-modal
          v-if="weeklyOpen"
          :tasks="board.tasks"
          :week-start="weeklyWeekStart"
          :week-label="weeklyWeekLabel"
          @close="closeWeeklyReport"
        />

        <Teleport to="body">
          <section
            v-if="taskMenu.open && menuTask"
            class="wb-card-menu"
            role="menu"
            aria-label="任务操作"
            :style="{
              left: taskMenu.x + 'px',
              top: taskMenu.y + 'px',
              maxHeight: 'calc(100vh - ' + (taskMenu.y + 8) + 'px)',
            }"
            @click.stop
            @contextmenu.prevent
          >
            <p class="wb-menu-label">状态</p>
            <div class="wb-menu-grid wb-menu-grid--status">
              <button
                v-for="column in menuStatuses"
                :key="'menu-status-' + column.id"
                type="button"
                class="wb-menu-choice wb-menu-status"
                :class="{ active: menuTask.columnId === column.id }"
                :style="{ '--menu-status-color': accentFor(column) }"
                @click="onMenuStatus(column.id)"
              >
                <i></i>
                <span>{{ column.title }}</span>
              </button>
            </div>

            <div class="wb-menu-sep"></div>

            <p class="wb-menu-label">优先级</p>
            <priority-selector
              compact
              :model-value="menuTask.priority"
              @select="onMenuPriority"
            />

            <div class="wb-menu-sep"></div>

            <button
              type="button"
              class="wb-menu-item wb-menu-pause"
              :class="{ paused: !!menuTask.pausedAt }"
              :disabled="menuPauseDisabled"
              :title="menuTask.pausedAt ? '继续工时' : '暂停工时'"
              @click="onMenuTogglePause"
            >
              <span class="icon" v-html="icon(menuTask.pausedAt ? 'play' : 'pause')"></span>
              <span>{{ menuTask.pausedAt ? '继续工时' : '暂停工时' }}</span>
            </button>

            <div class="wb-menu-sep"></div>

            <div class="wb-menu-label-row">
              <p class="wb-menu-label">工时</p>
              <span>折合 {{ menuWorkHoursText }}</span>
            </div>
            <div class="wb-menu-grid wb-menu-grid--hours">
              <button
                type="button"
                class="wb-menu-choice"
                title="折合工时减 1 小时"
                @click="onMenuAdjustWorkHours(-1)"
              >−1h</button>
              <button
                type="button"
                class="wb-menu-choice"
                title="折合工时加 1 小时"
                @click="onMenuAdjustWorkHours(1)"
              >+1h</button>
              <button
                type="button"
                class="wb-menu-choice wb-menu-auto"
                title="恢复自动折算（8 小时/天）"
                @click="onMenuResetWorkHours"
              >自动</button>
            </div>

            <div class="wb-menu-sep"></div>

            <button
              type="button"
              class="wb-menu-item wb-menu-pin"
              :class="{ pinned: menuTaskPinned }"
              :title="menuTaskPinned ? '从便签列表移除' : '固定到便签窗口'"
              @click="onMenuTogglePin"
            >
              <span class="icon" v-html="icon(menuTaskPinned ? 'bookmarkSolid' : 'bookmark')"></span>
              <span>{{ menuTaskPinned ? '取消固定便签' : '固定便签' }}</span>
            </button>

            <button
              v-if="menuTaskPinned"
              type="button"
              class="wb-menu-item"
              @click="onMenuOpenNote"
            >
              <span class="icon" v-html="icon('note')"></span>
              <span>打开便签窗口</span>
            </button>

            <div class="wb-menu-sep"></div>

            <button
              type="button"
              class="wb-menu-item wb-menu-delete"
              @click="onMenuDelete"
            >
              <span class="icon" v-html="icon('trash')"></span>
              <span>删除任务</span>
            </button>
          </section>

          <div v-if="toast" class="wb-toast" role="status">{{ toast }}</div>
        </Teleport>
      </div>
    `,
    // 初始化工作台数据、外观、任务草稿和全部交互方法。
    setup() {
      const board = reactive({ columns: [], tags: [], tasks: [] });
      const appearance = reactive({
        mode: 'system',
        background: 'solid',
        solid: '#EEF2FB',
      });
      const resolvedTheme = ref(
        window.MiTheme ? window.MiTheme.resolve(appearance.mode) : 'light'
      );
      // Ant Design 主题跟随工作台当前明暗模式。
      const antdTheme = computed(() => {
        if (!antd) return null;
        const dark = resolvedTheme.value === 'dark';
        return {
          algorithm: dark ? antd.theme.darkAlgorithm : antd.theme.defaultAlgorithm,
          token: {
            colorPrimary: '#6b5cf0',
            colorInfo: '#6b5cf0',
            colorBgContainer: dark
              ? 'rgba(255, 255, 255, 0.055)'
              : 'rgba(255, 255, 255, 0.32)',
            colorBgElevated: dark
              ? 'rgba(30, 34, 52, 0.98)'
              : 'rgba(255, 255, 255, 0.98)',
            colorText: dark ? '#edf0f8' : '#1b2233',
            colorTextPlaceholder: dark ? '#67718a' : '#8e97aa',
            colorBorder: 'transparent',
            colorSplit: dark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(26, 38, 64, 0.08)',
            borderRadius: 9,
            borderRadiusLG: 14,
            controlHeight: 36,
            fontSize: 12,
            fontFamily: '"Segoe UI", "Microsoft YaHei", "PingFang SC", system-ui, sans-serif',
            boxShadowSecondary: dark
              ? '0 28px 50px -24px rgba(0, 0, 0, 0.8)'
              : '0 28px 50px -26px rgba(31, 43, 78, 0.45)',
          },
        };
      });
      const settingsSection = ref('appearance');
      const loading = ref(true);
      const fatalError = ref('');
      const saveError = ref('');
      // 任务导出/导入：忙碌态、结果提示与待确认的导入文件。
      const dataBusy = ref(false);
      const dataNotice = ref('');
      const dataNoticeError = ref(false);
      const importPreview = ref(null);
      let dataNoticeTimer = 0;
      const view = ref('board');
      const taskOrigin = ref('board');
      const allQuery = ref('');
      const allSortKey = ref('createdAt');
      const allSortDir = ref('desc');
      const weeklyOpen = ref(false);
      const weeklyWeekStart = ref(0);
      const weeklyWeekLabel = ref('');
      // 顶部导航滑动胶囊的当前页签索引。
      const activeNavIndex = computed(() => {
        if (weeklyOpen.value) return 4;
        if (view.value === 'settings') return 5;
        if (view.value === 'recycle') return 3;
        if (view.value === 'bi' || (view.value === 'task' && taskOrigin.value === 'bi')) return 2;
        if (
          view.value === 'all-tasks' ||
          (view.value === 'task' && taskOrigin.value === 'all-tasks')
        ) {
          return 1;
        }
        return 0;
      });
      const taskMenu = reactive({ open: false, x: 0, y: 0, taskId: null });
      // 便签固定列表与窗口设置由主进程持有，这里只读副本。
      const note = reactive({
        pinnedIds: [],
        settings: {
          skin: 'glass',
          width: 336,
          height: 480,
          opacity: 0.94,
          alwaysOnTop: true,
          clickThrough: false,
          collapsed: false,
        },
        open: false,
      });
      let notePendingTaskId = '';
      let noteActionSeq = 0;
      let noteSettingsTimer = 0;
      let noteSettingsPending = null;
      const toast = ref('');
      let toastTimer = 0;
      let taskMenuListenersBound = false;
      const paletteOpen = ref(false);
      const quickOpen = ref(false);
      const quickSaving = ref(false);
      const quickError = ref('');
      const quickDraft = reactive({ title: '', note: '', columnId: '' });
      const quickTitleInput = ref(null);
      let quickCreatePending = false;
      const maximized = ref(false);
      const draggedId = ref('');
      const dragOverColumn = ref('');
      // 看板卡片的当前工时不写入任务字段，用轻量时钟推动运行中的任务定期重算。
      const boardClock = ref(Date.now());
      let boardClockTimer = 0;
      // 大功告成：右上角奖杯投放区。
      const trophyOver = ref(false);
      const achievedOpen = ref(false);
      let achievedOutsideBound = false;
      const taskDraft = reactive({
        id: null,
        title: '',
        note: '',
        priority: 'normal',
        due: '',
        dueTime: '',
        columnId: '',
        subtasks: [],
        predecessorIds: [],
        remarks: '',
        tags: [],
        startedAt: null,
        completedAt: null,
        pausedAt: null,
        hiddenAt: null,
        finalizedAt: null,
        deletedAt: null,
        workHours: null,
        createdAt: null,
        updatedAt: null,
      });
      // 截止日期的 Ant Design 值使用 dayjs，持久化仍保持 YYYY-MM-DD 字符串。
      const dueDayjs = computed({
        get() {
          if (!antd || !taskDraft.due) return null;
          const value = antd.dayjs(taskDraft.due);
          return value.isValid() ? value : null;
        },
        set(value) {
          taskDraft.due = value ? value.format('YYYY-MM-DD') : '';
          onTaskFieldChange();
        },
      });
      const taskPageError = ref('');
      const taskPageSaving = ref(false);
      const taskPageSaved = ref(false);
      const taskDirty = ref(false);
      const taskSubtaskDraft = ref('');
      const taskSubtaskInput = ref(null);
      const subtaskChildDraft = reactive({});
      const subtaskPanels = reactive({});
      const subtaskDeletingId = ref('');
      const subtaskDeleteCrashing = ref(false);
      const subtaskDeleteProgress = ref(0);
      const subtaskDeleteParticles = ref([]);
      const subtaskChildDragParentId = ref('');
      const subtaskChildDragId = ref('');
      const subtaskChildDropId = ref('');
      const subtaskChildDropAfter = ref(false);
      const subtaskDragId = ref('');
      const subtaskDropId = ref('');
      const subtaskDropAfter = ref(false);
      const predecessorOpen = ref(false);
      const predecessorSelection = ref([]);
      const springingAction = ref('');
      const deleteHoldActive = ref(false);
      const deleteCrashing = ref(false);
      const deleteParticles = ref([]);
      const deleteActionRef = ref(null);
      const taskTitleInput = ref(null);
      const settingsNotice = ref('');
      const newColumnTitle = ref('');
      const customError = ref('');
      const newTagTitle = ref('');
      const tagError = ref('');
      const ask = reactive({
        open: false,
        title: '',
        message: '',
        confirmText: '确认',
        kind: '',
        columnId: '',
        preset: '',
        taskId: '',
      });
      const subtaskMenu = reactive({ open: false, x: 0, y: 0, itemId: '' });

      let unwatchSystem = null;
      let taskSaveTimer = 0;
      let springTapTimer = 0;
      let draftVersion = 0;
      let subtaskDeleteTimer = 0;
      let subtaskDeleteFrame = 0;
      let subtaskDeleteParticleTimer = 0;
      let subtaskDeleteStartedAt = 0;
      let subtaskDeleteParticleId = 0;
      let saveInFlight = false;
      let saveQueued = false;
      let activeSavePromise = null;
      let deleteHoldFrame = 0;
      let deleteParticleTimer = 0;
      let deleteCrashTimer = 0;
      let deleteHoldStartedAt = 0;
      let deleteHoldProgress = 0;
      let deleteParticleId = 0;

      const DELETE_HOLD_MS = 1500;
      const DELETE_CRASH_MS = 560;

      const icon = (name) => icons[name] || '';
      const richText = window.MiRichText || null;
      const antd = window.MiAntd || null;
      const antdReady = Boolean(antd);
      const antdLocale = antd ? antd.locale : null;

      // 获取当前启用的状态列。
      const visibleColumns = computed(() => board.columns.filter((column) => column.enabled));

      // 当前有效任务：排除软删除、抽屉隐藏和大功告成任务。
      const activeTasks = computed(() =>
        board.tasks.filter(
          (task) => !task.deletedAt && !task.hiddenAt && !task.finalizedAt
        )
      );

      // 大功告成：已彻底完成、暂离看板的那些任务。
      const achievedTasks = computed(() =>
        board.tasks
          .filter((task) => Boolean(task.finalizedAt) && !task.deletedAt)
          .sort(
            (left, right) =>
              (Number(right.finalizedAt) || 0) - (Number(left.finalizedAt) || 0)
          )
      );

      // 回收站任务：按删除时间倒序。
      const deletedTasks = computed(() =>
        board.tasks
          .filter((task) => !!task.deletedAt)
          .sort((left, right) => (Number(right.deletedAt) || 0) - (Number(left.deletedAt) || 0))
      );

      const sling = reactive({
        queue: [],
        pullX: 0,
        pullY: 0,
        dragging: false,
        flying: false,
        over: false,
        launchX: 50,
        launchY: 50,
      });
      const slingStage = ref(null);
      let slingTimer = 0;
      let slingDrag = null;

      // 已装入弹弓、暂时从瀑布流隐藏的任务。
      const loadedTaskIds = computed(() => new Set(sling.queue));
      const availableDeletedTasks = computed(() =>
        deletedTasks.value.filter((task) => !loadedTaskIds.value.has(task.id))
      );
      const slingActiveTask = computed(() => {
        const id = sling.queue[sling.queue.length - 1];
        return board.tasks.find((task) => task.id === id && task.deletedAt) || null;
      });
      const slingStackTasks = computed(() =>
        sling.queue
          .slice(0, -1)
          .slice(-3)
          .reverse()
          .map((id) => board.tasks.find((task) => task.id === id && task.deletedAt))
          .filter(Boolean)
      );

      // 弹弓卡片位置、拉动位移与发射过渡。
      const slingCardStyle = computed(() => {
        const x = sling.flying ? sling.launchX : 50 + sling.pullX;
        const y = sling.flying ? sling.launchY : 84 + sling.pullY;
        const rotate = sling.flying ? -sling.pullX * 1.6 : sling.pullX * 0.2;
        return {
          left: `${x}%`,
          top: `${y}%`,
          opacity: sling.flying ? 0.16 : 1,
          transform: `translate(-50%, -50%) rotate(${rotate}deg)`,
          transition: sling.flying
            ? 'left 620ms cubic-bezier(.22,.8,.28,1), top 620ms cubic-bezier(.22,.8,.28,1), transform 620ms cubic-bezier(.22,.8,.28,1), opacity 620ms ease-in'
            : sling.dragging
              ? 'none'
              : 'left 180ms ease-out, top 180ms ease-out, transform 180ms ease-out',
        };
      });

      // 方向箭头位于发射方向前方，箭头朝向发射方向，尾部指向卡片。
      const slingArrowStyle = computed(() => {
        const x = 50 + sling.pullX;
        const y = 84 + sling.pullY;
        const launchX = -sling.pullX;
        const launchY = -sling.pullY;
        const length = Math.hypot(launchX, launchY);
        const unitX = length > 0.1 ? launchX / length : 0;
        const unitY = length > 0.1 ? launchY / length : -1;
        const angle = (Math.atan2(unitX, -unitY) * 180) / Math.PI;
        const offset = 54;
        return {
          left: `calc(${x}% + ${unitX * offset}px)`,
          top: `calc(${y}% + ${unitY * offset}px)`,
          transform: `translate(-50%, -50%) rotate(${angle}deg)`,
        };
      });

      // 计算层叠卡片的位移与缩放。
      function slingStackStyle(index) {
        return {
          left: '50%',
          top: '84%',
          opacity: `${Math.max(0.32, 0.62 - index * 0.1)}`,
          transform: `translate(-50%, -50%) translateY(${(index + 1) * 12}px) scale(${1 - (index + 1) * 0.045})`,
        };
      }

      // 把回收站卡片分到三列，按估算高度做简单瀑布流平衡。
      const recycleColumns = computed(() => {
        const columns = [[], [], []];
        const heights = [0, 0, 0];
        for (const task of availableDeletedTasks.value) {
          const index = heights.indexOf(Math.min(...heights));
          columns[index].push(task);
          const noteLength = String(task.note || '').replace(/<[^>]+>/g, '').length;
          heights[index] +=
            100 + Math.min(110, noteLength / 2) + (Array.isArray(task.tags) ? task.tags.length * 12 : 0);
        }
        return columns;
      });

      // 当前右键菜单指向的任务。
      const menuTask = computed(() =>
        board.tasks.find((task) => task.id === taskMenu.taskId) || null
      );

      // 已固定到便签的任务集合。
      const notePinnedSet = computed(() => new Set(note.pinnedIds));

      // 右键菜单里的任务是否已固定在便签。
      const menuTaskPinned = computed(() =>
        Boolean(menuTask.value && notePinnedSet.value.has(menuTask.value.id))
      );

      // 右键菜单的状态项跟随工作台已启用状态列。
      const menuStatuses = computed(() => visibleColumns.value);

      // 右键菜单的当前折合工时。
      const menuWorkHoursText = computed(() => {
        const task = menuTask.value;
        if (!task || !window.MiWeekly) return '0分钟';
        return window.MiWeekly.formatWorkHours(window.MiWeekly.taskWorkMs(task) ?? 0);
      });

      // 已完成任务不允许再切换暂停。
      const menuPauseDisabled = computed(
        () => !menuTask.value || menuTask.value.columnId === 'done'
      );

      // 统计看板任务总览数据。
      const stats = computed(() => {
        let doing = 0;
        let done = 0;
        let overdue = 0;
        for (const task of activeTasks.value) {
          if (task.columnId === 'doing') doing += 1;
          if (task.columnId === 'done') done += 1;
          if (isOverdue(task)) overdue += 1;
        }
        return { total: activeTasks.value.length, doing, done, overdue };
      });

      // 按状态列组织任务。
      const tasksByColumn = computed(() => {
        const map = new Map(board.columns.map((column) => [column.id, []]));
        for (const task of activeTasks.value) {
          const list = map.get(task.columnId);
          if (list) list.push(task);
        }
        return map;
      });

      // 全部任务页当前使用的返回文案。
      const taskBackLabel = computed(() => {
        if (taskOrigin.value === 'all-tasks') return '返回全部任务';
        if (taskOrigin.value === 'bi') return '返回数据看板';
        return '返回看板';
      });

      // 全部任务页包含「大功告成」的历史任务，但不含回收站和抽屉隐藏的任务。
      const allTasksSource = computed(() =>
        board.tasks.filter((task) => !task.deletedAt && !task.hiddenAt)
      );

      // 全部任务页的模糊搜索结果，默认按创建时间倒序。
      const allTaskRows = computed(() => {
        const query = allQuery.value.trim().toLowerCase();
        const source = query
          ? allTasksSource.value.filter((task) => allTaskSearchText(task).includes(query))
          : allTasksSource.value;
        const key = allSortKey.value === 'updatedAt' ? 'updatedAt' : 'createdAt';
        const direction = allSortDir.value === 'asc' ? 1 : -1;
        return [...source].sort((left, right) => {
          const leftValue = Number(left[key]) || 0;
          const rightValue = Number(right[key]) || 0;
          if (leftValue !== rightValue) return (leftValue - rightValue) * direction;
          return (Number(right.updatedAt) || 0) - (Number(left.updatedAt) || 0);
        });
      });

      // 判断当前是否为新建任务。
      const isNewTask = computed(() => !taskDraft.id);

      // 计算任务自动保存状态文案。
      const taskSaveLabel = computed(() => {
        if (saveError.value || taskPageError.value) return '未保存';
        if (taskPageSaving.value) return '保存中…';
        if (taskDirty.value) return '待保存';
        if (taskPageSaved.value) return '已自动保存';
        return '自动保存';
      });

      // 统计顶层子任务完成进度。
      const taskSubtaskProgress = computed(() => {
        const total = taskDraft.subtasks.length;
        const done = taskDraft.subtasks.filter((item) => item.done).length;
        return { total, done };
      });

      // 获取当前任务已关联的前置任务。
      const taskPredecessors = computed(() =>
        taskDraft.predecessorIds
          .map((id) => board.tasks.find((task) => task.id === id))
          .filter(Boolean)
      );

      // 按看板状态顺序生成任务导航序列。
      const taskNavOrder = computed(() => {
        const order = [];
        for (const column of board.columns) {
          order.push(...(tasksByColumn.value.get(column.id) || []));
        }
        for (const task of activeTasks.value) {
          if (!order.includes(task)) order.push(task);
        }
        return order;
      });

      // 获取当前任务在导航序列中的位置。
      const currentTaskNavIndex = computed(() => {
        if (!taskDraft.id) return -1;
        return taskNavOrder.value.findIndex((task) => task.id === taskDraft.id);
      });

      // 获取上一个任务。
      const previousTask = computed(() => {
        const index = currentTaskNavIndex.value;
        return index > 0 ? taskNavOrder.value[index - 1] : null;
      });

      // 获取下一个任务。
      const nextTask = computed(() => {
        const index = currentTaskNavIndex.value;
        if (index < 0) return null;
        return taskNavOrder.value[index + 1] || null;
      });

      // 生成前置任务搜索的可选条目。
      const predecessorPaletteItems = computed(() => {
        const items = [];
        for (const column of board.columns) {
          const accent = accentFor(column);
          for (const task of activeTasks.value) {
            if (task.columnId !== column.id || task.id === taskDraft.id) continue;
            const hintParts = [priorityLabel(task.priority)];
            if (task.due) hintParts.push(formatDue(task.due, task.dueTime));
            items.push({
              id: `predecessor:${task.id}`,
              kind: 'task',
              taskId: task.id,
              selectId: task.id,
              label: task.title,
              hint: hintParts.join(' · '),
              keywords: [
                task.title,
                notePreview(task.note),
                column.title,
                priorityLabel(task.priority),
              ]
                .filter(Boolean)
                .join(' '),
              color: accent,
              group: column.id,
              groupLabel: column.title,
              groupAccent: accent,
            });
          }
        }
        return items;
      });

      // 生成全局搜索的任务和命令条目。
      const paletteItems = computed(() => {
        const taskItems = activeTasks.value.map((task) => {
          const column = board.columns.find((item) => item.id === task.columnId);
          const hintParts = [column ? column.title : '未分类'];
          if (task.priority && task.priority !== 'normal') hintParts.push(priorityLabel(task.priority));
          return {
            id: `task:${task.id}`,
            kind: 'task',
            taskId: task.id,
            label: task.title,
            hint: hintParts.join(' · '),
            keywords: [task.title, notePreview(task.note), column ? column.title : '', priorityLabel(task.priority)]
              .filter(Boolean)
              .join(' '),
            color: column ? accentFor(column) : '#7f89a3',
          };
        });

        const actions = [
          {
            id: 'action:new',
            kind: 'action',
            action: 'new',
            label: '新建任务',
            hint: '操作',
            keywords: '新建 任务 create new',
            icon: 'plus',
          },
          {
            id: 'action:settings',
            kind: 'action',
            action: 'settings',
            label: '打开工作台设置',
            hint: '页面',
            keywords: '工作台设置 状态设置 工作台 外观 状态 设置 模块 工作流 settings',
            icon: 'settings',
          },
        ];

        if (view.value === 'settings' || view.value === 'task') {
          actions.push({
            id: 'action:board',
            kind: 'action',
            action: 'board',
            label: '返回看板',
            hint: '页面',
            keywords: '看板 返回 board',
            icon: 'workbench',
          });
        }

        return taskItems.concat(actions);
      });

      // 获取某个状态列下的任务列表。
      function columnTasks(column) {
        return tasksByColumn.value.get(column.id) || [];
      }

      // 统计某个状态列的任务数量。
      function columnTaskCount(column) {
        return (tasksByColumn.value.get(column.id) || []).length;
      }

      // 判断状态是否为内置状态。
      function isBuiltin(id) {
        return BUILTIN_IDS.has(id);
      }

      // 根据状态 ID 返回状态标题。
      // 获取状态列标题。
      function columnTitle(id) {
        const column = board.columns.find((item) => item.id === id);
        return column ? column.title : '未分类';
      }

      // 获取标签标题。
      function tagTitle(id) {
        const tag = board.tags.find((item) => item.id === id);
        return tag ? tag.title : id;
      }

      // 根据状态 ID 返回主题色。
      function accentForColumn(id) {
        const column = board.columns.find((item) => item.id === id);
        return column ? accentFor(column) : '#7f89a3';
      }

      // 切换当前任务上的标签。
      function toggleTaskTag(id) {
        if (!id) return;
        const current = Array.isArray(taskDraft.tags) ? taskDraft.tags : [];
        taskDraft.tags = current.includes(id)
          ? current.filter((tagId) => tagId !== id)
          : [...current, id];
        onTaskFieldChange();
      }

      // 新增一个自定义任务标签。
      function addTag() {
        const title = newTagTitle.value.trim();
        if (!title) {
          tagError.value = '请输入标签名称';
          return;
        }
        if (board.tags.some((tag) => tag.title.toLowerCase() === title.toLowerCase())) {
          tagError.value = '已经有同名标签了';
          return;
        }
        if (board.tags.length >= 30) {
          tagError.value = '标签数量已达上限';
          return;
        }
        board.tags.push({ id: uid('tag'), title });
        newTagTitle.value = '';
        tagError.value = '';
        persist();
      }

      // 删除自定义标签并清理所有任务引用。
      function removeTag(tag) {
        if (!tag || isBuiltinTag(tag)) return;
        board.tags = board.tags.filter((item) => item.id !== tag.id);
        for (const task of board.tasks) {
          if (Array.isArray(task.tags)) {
            task.tags = task.tags.filter((tagId) => tagId !== tag.id);
          }
        }
        if (Array.isArray(taskDraft.tags)) {
          taskDraft.tags = taskDraft.tags.filter((tagId) => tagId !== tag.id);
        }
        tagError.value = '';
        persist();
      }

      // 生成全部任务页的模糊搜索文本。
      function allTaskSearchText(task) {
        return helpers.allTaskSearchText(task, board.columns, board.tags);
      }

      // 切换全部任务页的创建/更新时间排序。
      function toggleAllSort(key) {
        if (key !== 'createdAt' && key !== 'updatedAt') return;
        if (allSortKey.value === key) {
          allSortDir.value = allSortDir.value === 'asc' ? 'desc' : 'asc';
          return;
        }
        allSortKey.value = key;
        allSortDir.value = 'desc';
      }

      // 应用工作台当前的外观主题。
      function applyAppearance() {
        if (!window.MiTheme) return;
        resolvedTheme.value = window.MiTheme.resolve(appearance.mode);
        window.MiTheme.apply(appearance.mode);
      }

      // 设置白昼、黑夜或跟随系统。
      function setAppearanceMode(mode) {
        if (!['light', 'dark', 'system'].includes(mode) || appearance.mode === mode) return;
        appearance.mode = mode;
        applyAppearance();
        persist();
      }

      // 设置工作台背景预设。
      function setAppearanceBackground(background) {
        if (!['sun', 'blush', 'solid'].includes(background) || appearance.background === background) {
          return;
        }
        appearance.background = background;
        persist();
      }

      // 处理纯色选择器的实时预览。
      function onSolidColorInput(event) {
        const color = normalizeSolid(event && event.target ? event.target.value : '');
        if (!color) return;
        appearance.solid = color;
        appearance.background = 'solid';
      }

      // 纯色选择完成后持久化。
      function onSolidColorChange() {
        persist();
      }

      // 应用一个常用纯色背景。
      function setSolidColor(color) {
        const value = normalizeSolid(color);
        if (!value) return;
        appearance.solid = value;
        appearance.background = 'solid';
        persist();
      }

      // 保存工作台完整状态。
      async function persist() {
        try {
          await api.updateWorkbench({
            appearance: {
              mode: appearance.mode,
              background: appearance.background,
              solid: appearance.solid,
            },
            tags: board.tags.map((tag) => ({ id: tag.id, title: tag.title })),
            columns: board.columns.map((column) => ({
              id: column.id,
              title: column.title,
              enabled: column.enabled,
            })),
            tasks: board.tasks.map((task) => ({
              id: task.id,
              title: task.title,
              note: sanitizeNote(task.note),
              remarks: sanitizeNote(task.remarks),
              priority: task.priority,
              due: task.due,
              dueTime: task.dueTime || '',
              columnId: task.columnId,
              status: task.status || task.columnId,
              subtasks: Array.isArray(task.subtasks)
                ? task.subtasks.map(subtaskSnapshot)
                : [],
              predecessorIds: Array.isArray(task.predecessorIds)
                ? [...task.predecessorIds]
                : [],
              tags: Array.isArray(task.tags) ? [...task.tags] : [],
              startedAt: task.startedAt ?? null,
              completedAt: task.completedAt ?? null,
              pausedAt: task.pausedAt ?? null,
              hiddenAt: task.hiddenAt ?? null,
              finalizedAt: task.finalizedAt ?? null,
              deletedAt: task.deletedAt ?? null,
              workHours: task.workHours == null ? null : task.workHours,
              createdAt: task.createdAt,
              updatedAt: task.updatedAt,
            })),
          });
          saveError.value = '';
          return true;
        } catch (error) {
          console.error('save workbench failed', error);
          saveError.value = '保存失败，请重试';
          return false;
        }
      }

      // 加载工作台、标签和外观数据。
      async function loadBoard() {
        loading.value = true;
        fatalError.value = '';
        try {
          const data = await api.getWorkbench();
          if (!data || !Array.isArray(data.columns) || !data.columns.length) {
            fatalError.value = '工作台数据为空，请重新加载。';
            return;
          }
          board.columns = data.columns;
          board.tags = Array.isArray(data.tags) ? data.tags : [];
          board.tasks = Array.isArray(data.tasks) ? data.tasks : [];
          if (data.appearance) {
            if (['light', 'dark', 'system'].includes(data.appearance.mode)) {
              appearance.mode = data.appearance.mode;
            }
            if (['sun', 'blush', 'solid'].includes(data.appearance.background)) {
              appearance.background = data.appearance.background;
            }
            const solid = normalizeSolid(data.appearance.solid);
            if (solid) appearance.solid = solid;
          }
          applyAppearance();
        } catch (error) {
          console.error('load workbench failed', error);
          fatalError.value = '读取工作台数据失败，请重新加载。';
        } finally {
          loading.value = false;
        }
      }

      // 导入文件里记录的导出时间，只用于提示，解析失败就不显示。
      const importPreviewDate = computed(() => {
        const raw = importPreview.value && importPreview.value.summary
          ? importPreview.value.summary.exportedAt
          : '';
        if (!raw) return '';
        const date = new Date(raw);
        if (Number.isNaN(date.getTime())) return '';
        return date.toLocaleDateString('zh-CN');
      });

      // 显示一条导入/导出结果提示，几秒后自动消失。
      function showDataNotice(text, isError = false) {
        dataNotice.value = text;
        dataNoticeError.value = Boolean(isError);
        if (dataNoticeTimer) clearTimeout(dataNoticeTimer);
        dataNoticeTimer = setTimeout(() => {
          dataNotice.value = '';
          dataNoticeError.value = false;
          dataNoticeTimer = 0;
        }, 6000);
      }

      // 导出任务备份；保存位置由主进程的保存对话框决定。
      async function exportTasks() {
        if (dataBusy.value) return;
        dataBusy.value = true;
        try {
          const result = await api.exportWorkbenchTasks();
          if (!result || result.canceled) return;
          if (!result.ok) {
            showDataNotice(result.error || '导出失败', true);
            return;
          }
          showDataNotice(`已导出 ${result.count} 个任务`);
        } catch (error) {
          console.error('export workbench failed', error);
          showDataNotice('导出失败，请重试', true);
        } finally {
          dataBusy.value = false;
        }
      }

      // 选择导入文件并解析；校验通过后再让用户选合并还是替换。
      async function pickImport() {
        if (dataBusy.value) return;
        dataBusy.value = true;
        try {
          const result = await api.pickWorkbenchImport();
          if (!result || result.canceled) return;
          if (!result.ok) {
            showDataNotice(result.error || '导入文件无法解析', true);
            return;
          }
          importPreview.value = result;
        } catch (error) {
          console.error('pick workbench import failed', error);
          showDataNotice('导入失败，请重试', true);
        } finally {
          dataBusy.value = false;
        }
      }

      // 取消本次导入，不动现有任务。
      function cancelImport() {
        importPreview.value = null;
      }

      // 把导入后的完整状态写回界面（主进程已经清洗过）。
      function applyImportedState(state) {
        if (!state) return;
        if (Array.isArray(state.columns) && state.columns.length) board.columns = state.columns;
        if (Array.isArray(state.tags)) board.tags = state.tags;
        board.tasks = Array.isArray(state.tasks) ? state.tasks : [];
        // 任务页/快捷创建都基于旧数据，导入后回到看板，避免停在已不存在的任务上。
        closeQuickCreate(true);
        taskDirty.value = false;
        view.value = 'board';
        saveError.value = '';
      }

      // 按合并或替换执行导入。
      async function applyImport(mode) {
        const preview = importPreview.value;
        if (!preview || dataBusy.value) return;
        dataBusy.value = true;
        try {
          const result = await api.applyWorkbenchImport({
            token: preview.token,
            mode: mode === 'replace' ? 'replace' : 'merge',
          });
          if (!result || !result.ok) {
            showDataNotice((result && result.error) || '导入失败', true);
            return;
          }
          applyImportedState(result.state);
          importPreview.value = null;
          const summary = result.summary || {};
          showDataNotice(
            result.mode === 'replace'
              ? `已替换为 ${summary.total || 0} 个任务`
              : `已合并：新增 ${summary.added || 0} 个，跳过重复 ${summary.skipped || 0} 个`
          );
        } catch (error) {
          console.error('apply workbench import failed', error);
          showDataNotice('导入失败，请重试', true);
        } finally {
          dataBusy.value = false;
        }
      }

      // 切换工作台页面并处理离开保存。
      async function switchView(next) {        closeTaskContextMenu();
        if (view.value === 'task' && next !== 'task') {
          await leaveTaskPage(next);
          return;
        }
        if (view.value === next) return;
        view.value = next;
        if (next === 'board') boardClock.value = Date.now();
        closeAsk();
        achievedOpen.value = false;
        if (next === 'settings') {
          settingsNotice.value = '';
          customError.value = '';
          newColumnTitle.value = '';
          tagError.value = '';
          newTagTitle.value = '';
        }
      }

      // 从当前状态列新建任务。
      function quickAdd() {
        const column = visibleColumns.value[0];
        openTaskPage(null, column ? column.id : '');
      }

      // 打开快速创建任务弹窗。
      function openQuickCreate(columnId) {
        if (view.value !== 'board' || loading.value || fatalError.value) return;
        if (quickOpen.value) return;
        quickDraft.title = '';
        quickDraft.note = '';
        quickDraft.columnId =
          columnId || (visibleColumns.value[0] ? visibleColumns.value[0].id : '');
        quickError.value = '';
        quickSaving.value = false;
        quickOpen.value = true;
        nextTick(() => {
          if (quickTitleInput.value) quickTitleInput.value.focus();
        });
      }

      // 从小球菜单进入快速创建：必要时先退出任务页或等待数据加载。
      async function openQuickCreateFromMenu() {
        if (quickOpen.value) return;
        if (loading.value || fatalError.value) {
          quickCreatePending = true;
          return;
        }
        if (view.value !== 'board') {
          const left = await leaveTaskPage('board');
          if (!left) return;
        }
        await nextTick();
        openQuickCreate();
      }

      // 关闭快速创建任务弹窗。
      function closeQuickCreate(force = false) {
        if (quickSaving.value && !force) return;
        quickOpen.value = false;
        quickSaving.value = false;
        quickError.value = '';
        quickDraft.title = '';
        quickDraft.note = '';
        quickDraft.columnId = '';
      }

      // 创建快速任务并写入看板。
      async function createQuickTask() {
        if (quickSaving.value) return;
        const title = quickDraft.title.trim();
        if (!title) {
          quickError.value = '请输入任务标题';
          await nextTick();
          if (quickTitleInput.value) quickTitleInput.value.focus();
          return;
        }
        if (!quickDraft.columnId) {
          quickError.value = '请选择任务状态';
          return;
        }

        quickSaving.value = true;
        quickError.value = '';
        const now = Date.now();
        board.tasks.unshift({
          id: uid('task'),
          title,
          note: quickDraft.note.trim(),
          remarks: '',
          priority: 'normal',
          due: '',
          columnId: quickDraft.columnId,
          subtasks: [],
          predecessorIds: [],
          tags: [],
          createdAt: now,
          updatedAt: now,
        });
        await persist();
        quickSaving.value = false;
        closeQuickCreate(true);
      }

      // 把任务移动到指定状态列。
      function moveTask(task, columnId) {
        if (!task || task.columnId === columnId) return;
        const index = board.tasks.indexOf(task);
        if (index >= 0) board.tasks.splice(index, 1);
        applyStatusLifecycle(task, columnId, Date.now());
        board.tasks.push(task);
      }

      // 移动任务到目标状态，并统一维护时间字段。
      function moveTaskToStatus(task, columnId) {
        if (!task) return false;
        if (task.columnId === columnId) {
          // 已大功告成的任务拖回原来的列，等于撤销大功告成。
          if (!task.finalizedAt) return false;
          task.finalizedAt = null;
          task.updatedAt = Date.now();
          persist();
          return true;
        }
        moveTask(task, columnId);
        task.updatedAt = Date.now();
        persist();
        return true;
      }

      // 统一更新任务字段并持久化。
      function updateTaskFields(task, patch) {
        if (!task) return;
        Object.assign(task, patch);
        task.updatedAt = Date.now();
        persist();
      }

      // 看板卡片上的当前工时；人工工时优先，否则按运行时长折算。
      function taskWorkHoursText(task) {
        return helpers.taskWorkHoursText(task, boardClock.value);
      }

      // 看板卡片是否处于工时暂停态；已完成任务不再显示暂停标记。
      function taskPaused(task) {
        return helpers.isTaskPaused(task);
      }

      // 显示轻量操作反馈。
      function showToast(message) {
        toast.value = message;
        if (toastTimer) window.clearTimeout(toastTimer);
        toastTimer = window.setTimeout(() => {
          toast.value = '';
          toastTimer = 0;
        }, 2400);
      }

      // 绑定只在菜单打开期间生效的全局关闭监听。
      function bindTaskMenuListeners() {
        if (taskMenuListenersBound) return;
        taskMenuListenersBound = true;
        window.addEventListener('click', onTaskMenuWindowClick, true);
        window.addEventListener('blur', onTaskMenuWindowBlur);
        window.addEventListener('keydown', onTaskMenuWindowKeydown, true);
      }

      // 解绑菜单全局关闭监听。
      function unbindTaskMenuListeners() {
        if (!taskMenuListenersBound) return;
        taskMenuListenersBound = false;
        window.removeEventListener('click', onTaskMenuWindowClick, true);
        window.removeEventListener('blur', onTaskMenuWindowBlur);
        window.removeEventListener('keydown', onTaskMenuWindowKeydown, true);
      }

      // 点击菜单外关闭菜单，并阻止这次点击穿透到卡片。
      function onTaskMenuWindowClick(event) {
        if (event.target instanceof Element && event.target.closest('.wb-card-menu')) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        closeTaskContextMenu();
      }

      // 窗口失去焦点时关闭菜单。
      function onTaskMenuWindowBlur() {
        closeTaskContextMenu();
      }

      // Escape 关闭菜单。
      function onTaskMenuWindowKeydown(event) {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        closeTaskContextMenu();
      }

      // 在卡片上打开任务上下文菜单。
      function openTaskContextMenu(task, event) {
        if (!task || !event) return;
        event.preventDefault();
        event.stopPropagation();
        taskMenu.x = Math.max(8, Math.min(event.clientX, window.innerWidth - 210));
        taskMenu.y = Math.max(8, Math.min(event.clientY, window.innerHeight - 380));
        taskMenu.taskId = task.id;
        taskMenu.open = true;
        bindTaskMenuListeners();
      }

      // 关闭任务上下文菜单。
      function closeTaskContextMenu() {
        if (!taskMenu.open) return;
        taskMenu.open = false;
        taskMenu.taskId = null;
        unbindTaskMenuListeners();
      }

      // 右键状态项：与拖拽落列共用同一迁移路径。
      function onMenuStatus(columnId) {
        const task = menuTask.value;
        closeTaskContextMenu();
        if (!task || task.columnId === columnId) return;
        moveTaskToStatus(task, columnId);
      }

      // 右键优先级项。
      function onMenuPriority(priority) {
        const task = menuTask.value;
        closeTaskContextMenu();
        if (!task || task.priority === priority) return;
        updateTaskFields(task, { priority });
      }

      // 暂停/继续工时；不改变状态列。
      function onMenuTogglePause() {
        const task = menuTask.value;
        closeTaskContextMenu();
        if (!task || task.columnId === 'done') return;
        const now = Date.now();
        if (task.pausedAt) {
          const pausedDuration = Math.max(0, now - task.pausedAt);
          if (task.startedAt) task.startedAt += pausedDuration;
          task.pausedAt = null;
          task.updatedAt = now;
          persist();
          showToast('▶ 已继续 · 工时恢复计算');
        } else {
          task.pausedAt = now;
          task.updatedAt = now;
          persist();
          showToast('⏸ 已暂停 · 该任务不再计入工时');
        }
      }

      // 调整折合工时，保留 1 位小数且不小于 0。
      function onMenuAdjustWorkHours(delta) {
        const task = menuTask.value;
        closeTaskContextMenu();
        if (!task) return;
        const current = taskWorkHours(task) ?? 0;
        const next = Math.round(Math.max(0, current + delta) * 10) / 10;
        updateTaskFields(task, { workHours: next });
      }

      // 清空人工工时，恢复自动折算。
      function onMenuResetWorkHours() {
        const task = menuTask.value;
        closeTaskContextMenu();
        if (!task) return;
        updateTaskFields(task, { workHours: undefined });
      }

      // 软删除任务，保留数据库记录。
      function onMenuDelete() {
        const task = menuTask.value;
        closeTaskContextMenu();
        if (!task) return;
        const now = Date.now();
        task.deletedAt = now;
        task.updatedAt = now;
        persist();
        showToast('任务已移入回收站');
      }

      // 合并主进程推送的便签快照（固定列表、设置与打开状态）。
      function applyNoteSnapshot(snapshot) {
        if (!snapshot || typeof snapshot !== 'object') return;
        if (Array.isArray(snapshot.pinnedIds)) note.pinnedIds = [...snapshot.pinnedIds];
        const next = snapshot.settings;
        if (next && typeof next === 'object') {
          if (noteSkins.some((skin) => skin.id === next.skin)) note.settings.skin = next.skin;
          note.settings.width = noteInt(next.width, 260, 620, note.settings.width);
          note.settings.height = noteInt(next.height, 320, 900, note.settings.height);
          note.settings.opacity = noteOpacity(next.opacity, note.settings.opacity);
          note.settings.alwaysOnTop = Boolean(next.alwaysOnTop);
          note.settings.clickThrough = Boolean(next.clickThrough);
          note.settings.collapsed = Boolean(next.collapsed);
        }
        note.open = Boolean(snapshot.open);
      }

      // 判断任务是否已经固定在便签。
      function isNotePinned(taskId) {
        return Boolean(taskId) && notePinnedSet.value.has(taskId);
      }

      // 固定或取消固定某个任务，供右键菜单与卡片书签按钮共用。
      async function toggleNotePin(task) {
        if (!task) return;
        const pinned = notePinnedSet.value.has(task.id);
        const seq = ++noteActionSeq;
        try {
          const snapshot = pinned
            ? await api.unpinNoteTask(task.id)
            : await api.pinNoteTask(task.id);
          if (seq === noteActionSeq) applyNoteSnapshot(snapshot);
          if (!pinned && snapshot && snapshot.error === 'limit') {
            showToast('便签最多固定 40 个任务');
          } else if (!pinned && snapshot && snapshot.error) {
            showToast('任务已不可用，无法固定');
          } else {
            showToast(pinned ? '已取消固定便签' : '已固定到便签');
          }
        } catch (error) {
          console.error('toggle note pin failed', error);
          showToast('便签操作失败，请重试');
        }
      }

      // 右键菜单：固定或取消固定便签。
      function onMenuTogglePin() {
        const task = menuTask.value;
        closeTaskContextMenu();
        toggleNotePin(task);
      }

      // 右键菜单：打开便签窗口。
      function onMenuOpenNote() {
        closeTaskContextMenu();
        api.openNote();
      }

      // 修改便签设置并同步主进程。
      async function updateNoteSettings(patch) {
        const seq = ++noteActionSeq;
        try {
          const snapshot = await api.updateNoteSettings(patch);
          if (seq === noteActionSeq) applyNoteSnapshot(snapshot);
        } catch (error) {
          console.error('update note settings failed', error);
          saveError.value = '便签设置保存失败，请重试';
          window.setTimeout(() => {
            if (saveError.value === '便签设置保存失败，请重试') saveError.value = '';
          }, 2600);
        }
      }

      // 合并连续的滑杆输入，避免拖动时每次都写库。
      function queueNoteSettings(patch, delay = 140) {
        noteSettingsPending = { ...(noteSettingsPending || {}), ...(patch || {}) };
        if (noteSettingsTimer) window.clearTimeout(noteSettingsTimer);
        noteSettingsTimer = window.setTimeout(() => {
          noteSettingsTimer = 0;
          flushNoteSettings();
        }, delay);
      }

      // 立即提交挂起的滑杆设置，最后一项优先。
      function flushNoteSettings(extraPatch) {
        if (noteSettingsTimer) {
          window.clearTimeout(noteSettingsTimer);
          noteSettingsTimer = 0;
        }
        const merged = { ...(noteSettingsPending || {}), ...(extraPatch || {}) };
        noteSettingsPending = null;
        if (Object.keys(merged).length) updateNoteSettings(merged);
      }

      // 尺寸滑杆拖动时先更新本地预览，并节流同步便签窗口。
      function onNoteSizeInput(key, event) {
        if (key !== 'width' && key !== 'height') return;
        const limits = key === 'width' ? [260, 620] : [320, 900];
        const value = Number(event && event.target ? event.target.value : NaN);
        if (!Number.isFinite(value)) return;
        const next = Math.round(Math.max(limits[0], Math.min(limits[1], value)));
        note.settings[key] = next;
        queueNoteSettings({ [key]: next });
      }

      // 尺寸滑杆松开后立即写入主进程。
      function onNoteSizeCommit(key, event) {
        if (key !== 'width' && key !== 'height') return;
        const limits = key === 'width' ? [260, 620] : [320, 900];
        const value = Number(event && event.target ? event.target.value : NaN);
        if (!Number.isFinite(value)) return;
        const next = Math.round(Math.max(limits[0], Math.min(limits[1], value)));
        note.settings[key] = next;
        flushNoteSettings({ [key]: next });
      }

      // 透明度滑杆拖动时先更新本地预览，并节流同步便签窗口。
      function onNoteOpacityInput(event) {
        const percent = Number(event && event.target ? event.target.value : NaN);
        if (!Number.isFinite(percent)) return;
        note.settings.opacity = noteOpacity(percent / 100, note.settings.opacity);
        queueNoteSettings({ opacity: note.settings.opacity });
      }

      // 透明度滑杆松开后立即写入主进程。
      function onNoteOpacityCommit(event) {
        const percent = Number(event && event.target ? event.target.value : NaN);
        if (!Number.isFinite(percent)) return;
        flushNoteSettings({ opacity: percent / 100 });
      }

      // 应用便签尺寸预设。
      function applyNoteSizePreset(preset) {
        if (!preset) return;
        note.settings.width = preset.width;
        note.settings.height = preset.height;
        flushNoteSettings({ width: preset.width, height: preset.height });
      }

      // 切换便签皮肤。
      function setNoteSkin(skin) {
        if (!noteSkins.some((item) => item.id === skin) || note.settings.skin === skin) return;
        note.settings.skin = skin;
        flushNoteSettings({ skin });
      }

      // 切换便签窗口行为。
      function setNoteFlag(key, value) {
        if (!['alwaysOnTop', 'clickThrough', 'collapsed'].includes(key)) return;
        if (note.settings[key] === Boolean(value)) return;
        note.settings[key] = Boolean(value);
        flushNoteSettings({ [key]: Boolean(value) });
      }

      // 打开便签窗口。
      function openNoteWindow() {
        api.openNote();
      }

      // 合并便签里改动的子任务状态。
      function applySubtaskStatusChanges(list, changes) {
        if (!Array.isArray(list)) return;
        for (const change of changes) {
          const item = list.find((entry) => entry.id === change.id);
          if (!item) continue;
          if (typeof change.status === 'string') item.status = change.status;
          item.done = Boolean(change.done);
        }
      }

      // 合并便签里改动的任务状态，避免覆盖工作台其它字段。
      function applyRemoteTaskPatch(patch) {
        if (!patch || !patch.taskId) return;
        const task = board.tasks.find((item) => item.id === patch.taskId);
        if (task) {
          if (typeof patch.columnId === 'string') task.columnId = patch.columnId;
          if ('status' in patch) task.status = patch.status;
          for (const key of ['startedAt', 'completedAt', 'pausedAt']) {
            if (key in patch) task[key] = patch[key];
          }
          for (const key of ['title', 'note', 'remarks', 'priority', 'due', 'dueTime']) {
            if (key in patch) task[key] = patch[key];
          }
          if (Array.isArray(patch.tags)) task.tags = patch.tags.slice();
          if (Number.isFinite(patch.updatedAt)) task.updatedAt = patch.updatedAt;
          if (Array.isArray(patch.subtasks)) {
            applySubtaskStatusChanges(task.subtasks, patch.subtasks);
          }
        }
        if (taskDraft.id === patch.taskId) {
          if (typeof patch.columnId === 'string') taskDraft.columnId = patch.columnId;
          for (const key of ['startedAt', 'completedAt', 'pausedAt']) {
            if (key in patch) taskDraft[key] = patch[key];
          }
          // 正在编辑且有未保存草稿时不覆盖用户内容，只合并状态类字段。
          if (!taskDirty.value) {
            for (const key of ['title', 'note', 'remarks', 'priority', 'due', 'dueTime']) {
              if (key in patch) taskDraft[key] = patch[key];
            }
            if (Array.isArray(patch.tags)) taskDraft.tags = patch.tags.slice();
          }
          if (Number.isFinite(patch.updatedAt)) taskDraft.updatedAt = patch.updatedAt;
          if (Array.isArray(patch.subtasks)) {
            applySubtaskStatusChanges(taskDraft.subtasks, patch.subtasks);
          }
        }
      }

      // 便签里新建任务后，把新任务插入看板内存；主进程已完成持久化。
      function applyCreatedTask(payload) {
        const task = payload && payload.task ? payload.task : payload;
        if (!task || !task.id) return;
        if (board.tasks.some((item) => item.id === task.id)) return;
        board.tasks.unshift(task);
        // 一句话记下可能顺手新建标签，工作台要把它们并进本地标签表，
        // 否则下一次整份快照会把任务上的新标签过滤掉。
        if (payload && Array.isArray(payload.tags)) {
          for (const tag of payload.tags) {
            if (!tag || !tag.id) continue;
            if (!board.tags.some((item) => item.id === tag.id)) {
              board.tags.push({ id: tag.id, title: tag.title });
            }
          }
        }
      }

      // 在便签里点开任务时，等工作台数据就绪后再打开详情页。
      function queueOpenTaskFromNote(taskId) {
        const id = String(taskId || '');
        if (!id) return;
        if (loading.value || !board.tasks.length) {
          notePendingTaskId = id;
          return;
        }
        notePendingTaskId = '';
        const task = board.tasks.find((item) => item.id === id && !item.deletedAt);
        if (!task) return;
        openTaskPage(task).catch((error) => console.error('open note task failed', error));
      }

      // 中键点击：按已启用状态顺序前进一格。
      function onTaskAuxClick(event, task) {
        if (!event || event.button !== 1 || !task) return;
        event.preventDefault();
        event.stopPropagation();
        closeTaskContextMenu();
        const columns = visibleColumns.value;
        if (!columns.length) return;
        const index = columns.findIndex((column) => column.id === task.columnId);
        const next = columns[(index + 1 + columns.length) % columns.length];
        if (next && next.id !== task.columnId) moveTaskToStatus(task, next.id);
      }

      // 开始拖动任务卡片。
      function onDragStart(event, task) {
        closeTaskContextMenu();
        if (event.target instanceof Element && event.target.closest('.wb-task-bookmark')) {
          event.preventDefault();
          return;
        }
        draggedId.value = task.id;
        dragOverColumn.value = '';
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', task.id);
      }

      // 结束任务拖动并清理状态。
      function onDragEnd() {
        draggedId.value = '';
        dragOverColumn.value = '';
      }

      // 处理任务拖入状态列。
      function onColumnDragOver(event, column) {
        if (!draggedId.value) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        dragOverColumn.value = column.id;
      }

      // 处理任务离开状态列。
      function onColumnDragLeave(event, column) {
        if (event.relatedTarget && event.currentTarget.contains(event.relatedTarget)) return;
        if (dragOverColumn.value === column.id) dragOverColumn.value = '';
      }

      // 把任务放入目标状态列。
      function onColumnDrop(event, column) {
        event.preventDefault();
        const id = draggedId.value || event.dataTransfer.getData('text/plain');
        const task = board.tasks.find((item) => item.id === id);
        if (task && (task.columnId !== column.id || task.finalizedAt)) {
          moveTaskToStatus(task, column.id);
        }
        draggedId.value = '';
        dragOverColumn.value = '';
      }

      // ---------------------------------------------------------
      // 大功告成：右上角奖杯。任务完成后再拖进奖杯，才算彻底完成。
      // ---------------------------------------------------------

      // 拖到奖杯上：高亮，允许放下。
      function onTrophyDragOver(event) {
        if (!draggedId.value) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        trophyOver.value = true;
      }

      // 离开奖杯：取消高亮。
      function onTrophyDragLeave(event) {
        if (event.relatedTarget && event.currentTarget.contains(event.relatedTarget)) return;
        trophyOver.value = false;
      }

      // 放下：标记大功告成，任务从看板 / 全部任务里淡出。
      function onTrophyDrop(event) {
        event.preventDefault();
        const id = draggedId.value || event.dataTransfer.getData('text/plain');
        const task = board.tasks.find((item) => item.id === id);
        trophyOver.value = false;
        draggedId.value = '';
        dragOverColumn.value = '';
        if (task) finalizeTask(task);
      }

      // 标记大功告成：补上完成时间，并写入 finalizedAt。
      function finalizeTask(task) {
        if (!task || task.finalizedAt) return false;
        const now = Date.now();
        task.finalizedAt = now;
        if (!task.completedAt) task.completedAt = now;
        task.updatedAt = now;
        persist();
        openAchievedPanel();
        showToast('大功告成');
        return true;
      }

      // 从奖杯里放回看板：回到原状态列继续编辑。
      function restoreAchievedTask(task) {
        if (!task || !task.finalizedAt) return false;
        task.finalizedAt = null;
        task.updatedAt = Date.now();
        persist();
        showToast('已放回看板');
        return true;
      }

      // 打开奖杯面板并绑定“点击外部关闭”。
      function openAchievedPanel() {
        achievedOpen.value = true;
        if (achievedOutsideBound) return;
        achievedOutsideBound = true;
        window.addEventListener('click', onAchievedOutsideClick, true);
      }

      // 打开 / 收起奖杯面板；面板外点击关闭。
      function toggleAchievedPanel() {
        if (achievedOpen.value) {
          achievedOpen.value = false;
          return;
        }
        openAchievedPanel();
      }

      function onAchievedOutsideClick(event) {
        if (!achievedOpen.value) return;
        const target = event.target;
        if (target instanceof Element && target.closest('.wb-trophy-wrap')) return;
        achievedOpen.value = false;
      }

      // 清除任务自动保存定时器。
      function clearTaskSaveTimer() {
        if (taskSaveTimer) {
          window.clearTimeout(taskSaveTimer);
          taskSaveTimer = 0;
        }
      }

      // 重置任务编辑草稿和临时状态。
      function resetTaskDraft() {
        cancelDeleteHold(true);
        clearTaskSaveTimer();
        taskDraft.id = null;
        taskDraft.title = '';
        taskDraft.note = '';
        taskDraft.priority = 'normal';
        taskDraft.due = '';
        taskDraft.columnId = '';
        taskDraft.subtasks = [];
        taskDraft.predecessorIds = [];
        taskDraft.remarks = '';
        taskDraft.tags = [];
        taskDraft.startedAt = null;
        taskDraft.completedAt = null;
        taskDraft.pausedAt = null;
        taskDraft.hiddenAt = null;
        taskDraft.finalizedAt = null;
        taskDraft.deletedAt = null;
        taskDraft.workHours = null;
        taskDraft.createdAt = null;
        taskDraft.updatedAt = null;
        taskSubtaskDraft.value = '';
        clearSubtaskTransient();
        predecessorOpen.value = false;
        predecessorSelection.value = [];
        taskPageError.value = '';
        taskPageSaved.value = false;
        taskPageSaving.value = false;
        taskDirty.value = false;
        draftVersion = 0;
        saveQueued = false;
      }

      // 打开任务创建或编辑页。
      async function openTaskPage(task, columnId, origin = 'board') {
        if (view.value === 'task') {
          const ok = await flushTaskDraft();
          if (!ok) return;
        }
        if (deleteCrashing.value) return;
        taskOrigin.value =
          origin === 'all-tasks' || origin === 'bi' ? origin : 'board';
        cancelDeleteHold(true);
        clearTaskSaveTimer();
        saveQueued = false;
        taskPageError.value = '';
        taskPageSaved.value = false;
        taskPageSaving.value = false;
        taskDirty.value = false;
        draftVersion = 0;

        if (task) {
          taskDraft.id = task.id;
          taskDraft.title = task.title;
          taskDraft.note = task.note;
          taskDraft.priority = task.priority;
          taskDraft.due = task.due;
          taskDraft.dueTime = task.dueTime || '';
          taskDraft.columnId = task.columnId;
          taskDraft.subtasks = Array.isArray(task.subtasks)
            ? task.subtasks.map((item) => ({
                id: item.id,
                title: item.title,
                done: Boolean(item.done),
                status: item.status || (item.done ? 'done' : 'todo'),
                content: item.content || '',
                note: item.note || item.remark || '',
                remark: item.remark || item.note || '',
                inReport: item.inReport !== false,
                detailInReport: item.detailInReport !== false,
                children: Array.isArray(item.children)
                  ? item.children.map((child) => ({
                      id: child.id,
                      title: child.title,
                      done: Boolean(child.done),
                      status: child.status || (child.done ? 'done' : 'todo'),
                      note: child.note || child.remark || '',
                      remark: child.remark || child.note || '',
                      inReport: child.inReport !== false,
                      detailInReport: child.detailInReport !== false,
                    }))
                  : [],
              }))
            : [];
          taskDraft.predecessorIds = Array.isArray(task.predecessorIds)
            ? [...task.predecessorIds]
            : [];
          taskDraft.remarks = task.remarks || '';
          taskDraft.tags = Array.isArray(task.tags) ? [...task.tags] : [];
          taskDraft.startedAt = task.startedAt ?? null;
          taskDraft.completedAt = task.completedAt ?? null;
          taskDraft.pausedAt = task.pausedAt ?? null;
          taskDraft.hiddenAt = task.hiddenAt ?? null;
          taskDraft.finalizedAt = task.finalizedAt ?? null;
          taskDraft.deletedAt = task.deletedAt ?? null;
          taskDraft.workHours = task.workHours == null ? null : task.workHours;
          taskDraft.createdAt = task.createdAt;
          taskDraft.updatedAt = task.updatedAt;
        } else {
          const now = Date.now();
          const fallbackColumn = visibleColumns.value[0];
          taskDraft.id = null;
          taskDraft.title = '';
          taskDraft.note = '';
          taskDraft.priority = 'normal';
          taskDraft.due = '';
          taskDraft.dueTime = '';
          taskDraft.columnId = columnId || (fallbackColumn ? fallbackColumn.id : '');
          taskDraft.subtasks = [];
          taskDraft.predecessorIds = [];
          taskDraft.remarks = '';
          taskDraft.tags = [];
          taskDraft.startedAt = null;
          taskDraft.completedAt = null;
          taskDraft.pausedAt = null;
          taskDraft.hiddenAt = null;
          taskDraft.finalizedAt = null;
          taskDraft.deletedAt = null;
          taskDraft.workHours = null;
          taskDraft.startedAt = taskDraft.columnId === 'doing' ? now : null;
          taskDraft.completedAt = taskDraft.columnId === 'done' ? now : null;
          taskDraft.pausedAt =
            taskDraft.columnId === 'review' || taskDraft.columnId === 'unknown' ? now : null;
          taskDraft.createdAt = now;
          taskDraft.updatedAt = now;
        }
        taskSubtaskDraft.value = '';
        clearSubtaskTransient();
        predecessorOpen.value = false;
        predecessorSelection.value = [];

        view.value = 'task';
        await nextTick();
        if (taskTitleInput.value) taskTitleInput.value.focus();
      }

      // 从数据看板打开任务详情，返回时回到数据看板。
      function openTaskFromBi(task) {
        if (!task) return;
        closeTaskContextMenu();
        openTaskPage(task, task.columnId, 'bi');
      }

      // 离开任务页前保存草稿。
      async function leaveTaskPage(target = 'board') {
        if (deleteCrashing.value) return false;
        cancelDeleteHold();
        clearTaskSaveTimer();
        if (view.value !== 'task') {
          view.value = target;
          return true;
        }
        if (saveInFlight && activeSavePromise) await activeSavePromise;
        if (taskDirty.value && taskDraft.title.trim()) {
          const ok = await saveTaskDraft();
          if (!ok) return false;
        }
        if (view.value !== 'task') return false;
        view.value = target;
        if (target === 'settings') {
          settingsNotice.value = '';
          customError.value = '';
          newColumnTitle.value = '';
        }
        resetTaskDraft();
        return true;
      }

      // 完成任务编辑并返回来源页面。
      async function finishTaskPage() {
        if (!taskDraft.title.trim()) return;
        await leaveTaskPage(taskOrigin.value);
      }

      // 更新长按删除的进度和抖动变量。
      function setDeleteHoldVars(progress, shakeX = 0, shakeY = 0, shakeRotate = 0) {
        const element = deleteActionRef.value;
        if (!element) return;
        element.style.setProperty('--hold-progress', `${(progress * 100).toFixed(2)}%`);
        element.style.setProperty('--shake-x', `${shakeX.toFixed(2)}px`);
        element.style.setProperty('--shake-y', `${shakeY.toFixed(2)}px`);
        element.style.setProperty('--shake-rotate', `${shakeRotate.toFixed(2)}deg`);
      }

      // 清理长按删除相关定时器。
      function clearDeleteTimers() {
        if (deleteHoldFrame) {
          window.cancelAnimationFrame(deleteHoldFrame);
          deleteHoldFrame = 0;
        }
        if (deleteParticleTimer) {
          window.clearInterval(deleteParticleTimer);
          deleteParticleTimer = 0;
        }
      }

      // 清理删除破碎动画定时器。
      function clearDeleteCrashTimer() {
        if (deleteCrashTimer) {
          window.clearTimeout(deleteCrashTimer);
          deleteCrashTimer = 0;
        }
      }

      // 重置长按删除的视觉状态。
      function resetDeleteHoldVisuals() {
        deleteHoldProgress = 0;
        deleteParticles.value = [];
        setDeleteHoldVars(0, 0, 0, 0);
      }

      // 取消长按删除并复位。
      function cancelDeleteHold(force = false) {
        if (deleteCrashing.value && !force) return;
        clearDeleteTimers();
        if (force) clearDeleteCrashTimer();
        deleteHoldActive.value = false;
        deleteCrashing.value = false;
        resetDeleteHoldVisuals();
      }

      // 生成一个删除检测粒子。
      function spawnDeleteParticle(burst = false) {
        const progress = deleteHoldProgress;
        const fromFace = !burst && Math.random() < 0.45;
        const x = burst
          ? 12 + Math.random() * 76
          : Math.min(96, Math.max(4, progress * 92 + 4 + (Math.random() * 10 - 5)));
        const fromTop = Math.random() < 0.5;
        const id = ++deleteParticleId;
        const color = ['#ff4d5a', '#ff7250', '#ffb340', '#ffe0b0'][Math.floor(Math.random() * 4)];
        const dy = fromFace
          ? -(28 + Math.random() * 42)
          : (fromTop ? -1 : 1) * (burst ? 52 + Math.random() * 76 : 20 + Math.random() * 50);
        const style = {
          '--x': `${x}%`,
          '--y': fromFace ? `${35 + Math.random() * 30}%` : fromTop ? '-8%' : '108%',
          '--dx': `${(Math.random() - 0.5) * (burst ? 110 : fromFace ? 46 : 52)}px`,
          '--dy': `${dy}px`,
          '--size': `${(burst ? 3.5 : 3) + Math.random() * (burst ? 5 : 4.5)}px`,
          '--particle-color': color,
          '--particle-duration': `${burst ? 600 + Math.random() * 400 : 560 + Math.random() * 440}ms`,
        };
        deleteParticles.value.push({ id, style });
        window.setTimeout(() => {
          deleteParticles.value = deleteParticles.value.filter((particle) => particle.id !== id);
        }, 1000);
      }

      // 推进长按删除的进度。
      function tickDeleteHold(now) {
        deleteHoldFrame = 0;
        if (!deleteHoldActive.value || deleteCrashing.value) return;

        const progress = Math.min(1, (now - deleteHoldStartedAt) / DELETE_HOLD_MS);
        deleteHoldProgress = progress;
        const amplitude = 0.6 + progress * 5;
        const shakeX = (Math.sin(now / 18) + Math.sin(now / 7.3) * 0.45) * amplitude;
        const shakeY = (Math.cos(now / 22) + Math.sin(now / 9.1) * 0.35) * amplitude * 0.75;
        const shakeRotate = Math.sin(now / 41) * (0.25 + progress * 1.4);
        setDeleteHoldVars(progress, shakeX, shakeY, shakeRotate);

        if (progress >= 1) {
          completeDeleteHold();
          return;
        }
        deleteHoldFrame = window.requestAnimationFrame(tickDeleteHold);
      }

      // 完成长按删除并触发删除。
      function completeDeleteHold() {
        clearDeleteTimers();
        deleteHoldActive.value = false;
        deleteCrashing.value = true;
        deleteHoldProgress = 1;
        setDeleteHoldVars(1, 0, 0, 0);

        for (let i = 0; i < 32; i += 1) spawnDeleteParticle(true);

        deleteCrashTimer = window.setTimeout(() => {
          deleteCrashTimer = 0;
          deleteTaskFromPage();
        }, DELETE_CRASH_MS);
      }

      // 开始长按删除任务。
      function startDeleteHold(event) {
        if (deleteCrashing.value || !taskDraft.id) return;
        if (event) {
          if (event.button !== undefined && event.button !== 0) return;
          event.preventDefault();
          try {
            event.currentTarget.setPointerCapture(event.pointerId);
          } catch (error) {
            // Pointer capture is best effort; keyboard holds have no pointer id.
          }
        }
        if (deleteHoldActive.value) return;

        clearDeleteTimers();
        clearDeleteCrashTimer();
        deleteParticles.value = [];
        deleteCrashing.value = false;
        deleteHoldActive.value = true;
        deleteHoldProgress = 0;
        deleteHoldStartedAt = performance.now();
        setDeleteHoldVars(0, 0, 0, 0);
        for (let i = 0; i < 6; i += 1) spawnDeleteParticle();

        deleteParticleTimer = window.setInterval(() => {
          if (!deleteHoldActive.value) return;
          spawnDeleteParticle();
          if (deleteHoldProgress > 0.35) spawnDeleteParticle();
        }, 52);

        deleteHoldFrame = window.requestAnimationFrame(tickDeleteHold);
      }

      // 结束长按删除任务。
      function endDeleteHold(event) {
        if (event && event.currentTarget) {
          try {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
              event.currentTarget.releasePointerCapture(event.pointerId);
            }
          } catch (error) {
            // The capture may already be gone.
          }
        }
        if (deleteCrashing.value) return;
        cancelDeleteHold();
      }

      // 处理长按删除的键盘按下。
      function onDeleteKeydown(event) {
        if (event.key !== ' ' && event.key !== 'Enter') return;
        event.preventDefault();
        if (event.repeat) return;
        startDeleteHold();
      }

      // 处理长按删除的键盘松开。
      function onDeleteKeyup(event) {
        if (event.key !== ' ' && event.key !== 'Enter') return;
        event.preventDefault();
        endDeleteHold();
      }

      // 窗口失焦时清理拖拽和删除状态。
      function onWindowBlur() {
        cancelDeleteHold();
        onSubtaskChildDragEnd();
      }

      // 安排一次任务自动保存。
      function scheduleTaskSave(delay = 700) {
        clearTaskSaveTimer();
        taskSaveTimer = window.setTimeout(() => {
          taskSaveTimer = 0;
          saveTaskDraft();
        }, delay);
      }

      // 标记任务字段变更并排队保存。
      function onTaskFieldChange() {
        taskPageError.value = '';
        taskPageSaved.value = false;
        taskDirty.value = true;
        draftVersion += 1;
        scheduleTaskSave();
      }

      // 更新任务内容的富文本。
      function onTaskNoteChange(html) {
        taskDraft.note = html;
        onTaskFieldChange();
      }

      // 提取富文本任务内容的纯文本预览。
      function notePreview(note) {
        return richText ? richText.plainText(note || '') : String(note || '');
      }

      // 清洗任务内容 HTML。
      function sanitizeNote(note) {
        return richText ? richText.sanitizeHtml(note || '') : String(note || '');
      }

      // 生成子任务的持久化快照。
      function subtaskSnapshot(item) {
        const source = item || {};
        return {
          id: source.id,
          title: String(source.title || '').trim(),
          done: Boolean(source.done),
          status: source.status || (source.done ? 'done' : 'todo'),
          content: sanitizeNote(source.content || ''),
          note: String(source.note || source.remark || '').trim(),
          remark: String(source.remark || source.note || '').trim(),
          inReport: source.inReport !== false,
          detailInReport: source.detailInReport !== false,
          children: Array.isArray(source.children)
            ? source.children
                .map((child) => ({
                  id: child.id,
                  title: String(child.title || '').trim(),
                  done: Boolean(child.done),
                  status: child.status || (child.done ? 'done' : 'todo'),
                  note: String(child.note || child.remark || '').trim(),
                  remark: String(child.remark || child.note || '').trim(),
                  inReport: child.inReport !== false,
                  detailInReport: child.detailInReport !== false,
                }))
                .filter((child) => child.title)
            : [],
        };
      }

      // 清理子任务临时输入和拖拽状态。
      function clearSubtaskTransient() {
        for (const key of Object.keys(subtaskChildDraft)) delete subtaskChildDraft[key];
        for (const key of Object.keys(subtaskPanels)) delete subtaskPanels[key];
        subtaskChildDragParentId.value = '';
        subtaskChildDragId.value = '';
        subtaskChildDropId.value = '';
        subtaskChildDropAfter.value = false;
        subtaskDragId.value = '';
        subtaskDropId.value = '';
        subtaskDropAfter.value = false;
        clearSubtaskDeleteAnimation();
      }

      // 停止并重置子任务删除按钮动画。
      function clearSubtaskDeleteAnimation() {
        if (subtaskDeleteTimer) {
          window.clearTimeout(subtaskDeleteTimer);
          subtaskDeleteTimer = 0;
        }
        if (subtaskDeleteFrame) {
          window.cancelAnimationFrame(subtaskDeleteFrame);
          subtaskDeleteFrame = 0;
        }
        if (subtaskDeleteParticleTimer) {
          window.clearInterval(subtaskDeleteParticleTimer);
          subtaskDeleteParticleTimer = 0;
        }
        subtaskDeletingId.value = '';
        subtaskDeleteCrashing.value = false;
        subtaskDeleteProgress.value = 0;
        subtaskDeleteParticles.value = [];
      }

      // 生成一个子任务删除粒子。
      function spawnSubtaskDeleteParticle(burst = false) {
        const progress = subtaskDeleteProgress.value / 100;
        const fromFace = !burst && Math.random() < 0.45;
        const x = burst
          ? 12 + Math.random() * 76
          : Math.min(96, Math.max(4, progress * 92 + 4 + (Math.random() * 10 - 5)));
        const fromTop = Math.random() < 0.5;
        const id = ++subtaskDeleteParticleId;
        const style = {
          '--x': `${x}%`,
          '--y': fromFace ? `${35 + Math.random() * 30}%` : fromTop ? '-8%' : '108%',
          '--dx': `${(Math.random() - 0.5) * (burst ? 90 : fromFace ? 38 : 44)}px`,
          '--dy': `${
            fromFace
              ? -(22 + Math.random() * 34)
              : (fromTop ? -1 : 1) * (burst ? 44 + Math.random() * 64 : 18 + Math.random() * 42)
          }px`,
          '--size': `${(burst ? 3 : 2.5) + Math.random() * (burst ? 4 : 3.5)}px`,
          '--particle-color': ['#ff4d5a', '#ff7250', '#ffb340', '#ffe0b0'][
            Math.floor(Math.random() * 4)
          ],
          '--particle-duration': `${burst ? 600 + Math.random() * 360 : 520 + Math.random() * 380}ms`,
        };
        subtaskDeleteParticles.value.push({ id, style });
        window.setTimeout(() => {
          subtaskDeleteParticles.value = subtaskDeleteParticles.value.filter(
            (particle) => particle.id !== id
          );
        }, 1000);
      }

      // 推进子任务删除按钮的长按进度。
      function tickSubtaskDelete(now) {
        subtaskDeleteFrame = 0;
        if (!subtaskDeletingId.value || subtaskDeleteCrashing.value) return;
        const progress = Math.min(1, (now - subtaskDeleteStartedAt) / DELETE_HOLD_MS);
        subtaskDeleteProgress.value = progress * 100;
        if (progress >= 1) {
          completeSubtaskDelete();
          return;
        }
        subtaskDeleteFrame = window.requestAnimationFrame(tickSubtaskDelete);
      }

      // 完成长按并播放删除按钮的撕裂动画。
      function completeSubtaskDelete() {
        if (!subtaskDeletingId.value || subtaskDeleteCrashing.value) return;
        if (subtaskDeleteFrame) {
          window.cancelAnimationFrame(subtaskDeleteFrame);
          subtaskDeleteFrame = 0;
        }
        if (subtaskDeleteParticleTimer) {
          window.clearInterval(subtaskDeleteParticleTimer);
          subtaskDeleteParticleTimer = 0;
        }
        subtaskDeleteProgress.value = 100;
        subtaskDeleteCrashing.value = true;
        for (let index = 0; index < 30; index += 1) spawnSubtaskDeleteParticle(true);
        subtaskDeleteTimer = window.setTimeout(() => {
          const id = subtaskDeletingId.value;
          subtaskDeleteTimer = 0;
          clearSubtaskDeleteAnimation();
          removeSubtask(id);
        }, DELETE_CRASH_MS);
      }

      // 开始长按子任务删除按钮。
      function startSubtaskDelete(item, event) {
        if (!item || subtaskDeletingId.value) return;
        if (event && event.pointerId != null) {
          if (event.button !== 0) return;
          event.preventDefault();
          const target = event.currentTarget;
          if (target && typeof target.setPointerCapture === 'function') {
            target.setPointerCapture(event.pointerId);
          }
        }
        clearSubtaskDeleteAnimation();
        subtaskDeletingId.value = item.id;
        subtaskDeleteCrashing.value = false;
        subtaskDeleteProgress.value = 0;
        subtaskDeleteStartedAt = performance.now();
        subtaskDeleteParticleTimer = window.setInterval(
          () => spawnSubtaskDeleteParticle(false),
          65
        );
        subtaskDeleteFrame = window.requestAnimationFrame(tickSubtaskDelete);
      }

      // 结束子任务删除按钮的长按。
      function endSubtaskDelete() {
        if (subtaskDeleteCrashing.value) return;
        cancelSubtaskDelete();
      }

      // 取消子任务删除按钮的长按。
      function cancelSubtaskDelete(force = false) {
        if (subtaskDeleteCrashing.value && !force) return;
        clearSubtaskDeleteAnimation();
      }

      // 支持键盘长按子任务删除按钮。
      function onSubtaskDeleteKeydown(item, event) {
        if (event.key !== ' ' && event.key !== 'Enter') return;
        event.preventDefault();
        if (event.repeat) return;
        startSubtaskDelete(item, event);
      }

      // 处理子任务删除按钮的键盘松开。
      function onSubtaskDeleteKeyup(event) {
        if (event.key !== ' ' && event.key !== 'Enter') return;
        event.preventDefault();
        endSubtaskDelete();
      }

      // 判断子任务的备注或添加子任务面板是否展开。
      function isSubtaskPanelOpen(item, panel) {
        if (!item || !panel) return false;
        return Boolean(subtaskPanels[item.id] && subtaskPanels[item.id][panel]);
      }

      // 切换子任务的备注、内容或添加子任务面板。
      function toggleSubtaskPanel(item, panel) {
        if (!item || !panel) return;
        const current = subtaskPanels[item.id] || {};
        subtaskPanels[item.id] = { ...current, [panel]: !current[panel] };
      }

      // 子任务内容的纯文本预览；没有内容时返回空串，内容区保持收起。
      // 以 id + 原始 HTML 做缓存，避免每次渲染都为每条子任务重新解析 DOM。
      const subtaskPreviewCache = new Map();
      function subtaskContentPreview(item) {
        if (!item || !item.content) return '';
        const source = String(item.content);
        const cached = subtaskPreviewCache.get(item.id);
        if (cached && cached.source === source) return cached.text;
        const text = notePreview(source).replace(/\s+/g, ' ').trim();
        subtaskPreviewCache.set(item.id, { source, text });
        return text;
      }

      // 判断子任务的正文区域是否有可见内容，避免空面板撑高卡片。
      function subtaskBodyVisible(item) {
        if (!item) return false;
        if (isSubtaskPanelOpen(item, 'content') || subtaskContentPreview(item)) return true;
        if (isSubtaskPanelOpen(item, 'note') || (item.note && item.note.trim())) return true;
        return Boolean(
          (Array.isArray(item.children) && item.children.length) ||
            isSubtaskPanelOpen(item, 'childAdd')
        );
      }

      // 播放圆形添加按钮的点击弹簧反馈。
      function springTap(action) {
        if (!action) return;
        if (springTapTimer) {
          window.clearTimeout(springTapTimer);
          springTapTimer = 0;
        }
        springingAction.value = action;
        springTapTimer = window.setTimeout(() => {
          springingAction.value = '';
          springTapTimer = 0;
        }, 430);
      }

      // 添加一个子任务。
      function addSubtask() {
        const title = taskSubtaskDraft.value.trim();
        if (!title) {
          if (taskSubtaskInput.value) taskSubtaskInput.value.focus();
          return;
        }
        taskDraft.subtasks.push({
          id: uid('subtask'),
          title,
          done: false,
          status: 'todo',
          content: '',
          note: '',
          remark: '',
          inReport: true,
          detailInReport: true,
          children: [],
        });
        taskSubtaskDraft.value = '';
        onTaskFieldChange();
        nextTick(() => {
          if (taskSubtaskInput.value) taskSubtaskInput.value.focus();
        });
      }

      // 切换子任务完成状态。
      function toggleSubtask(item) {
        item.done = !item.done;
        item.status = item.done ? 'done' : 'todo';
        onTaskFieldChange();
      }

      // 通过状态标签更新子任务。
      function onSubtaskStatusChange(item, status) {
        if (!item) return;
        item.status = status === 'done' || status === 'doing' ? status : 'todo';
        item.done = item.status === 'done';
        onTaskFieldChange();
      }

      // 关闭子任务右键菜单。
      function closeSubtaskMenu() {
        subtaskMenu.open = false;
        subtaskMenu.itemId = '';
        window.removeEventListener('pointerdown', onSubtaskMenuOutside, true);
        window.removeEventListener('keydown', onSubtaskMenuKeydown);
      }

      // 点击菜单外部时关闭子任务菜单。
      function onSubtaskMenuOutside(event) {
        const target = event.target;
        if (target instanceof Element && target.closest('.wb-subtask-menu')) return;
        closeSubtaskMenu();
      }

      // 按 Esc 关闭子任务菜单。
      function onSubtaskMenuKeydown(event) {
        if (event.key === 'Escape') closeSubtaskMenu();
      }

      // 在鼠标位置打开子任务右键菜单。
      function openSubtaskMenu(item, event) {
        if (!item) return;
        closeSubtaskMenu();
        const width = 190;
        const height = 58;
        const x = Math.min(Math.max(8, event.clientX), window.innerWidth - width - 8);
        const y = Math.min(Math.max(8, event.clientY), window.innerHeight - height - 8);
        subtaskMenu.open = true;
        subtaskMenu.itemId = item.id;
        subtaskMenu.x = x;
        subtaskMenu.y = y;
        window.addEventListener('pointerdown', onSubtaskMenuOutside, true);
        window.addEventListener('keydown', onSubtaskMenuKeydown);
      }

      // 从右键菜单把子任务改为独立任务。
      function convertSubtaskFromMenu() {
        const item = taskDraft.subtasks.find((entry) => entry.id === subtaskMenu.itemId);
        closeSubtaskMenu();
        if (item) promoteSubtaskToTask(item);
      }

      // 将编辑页的子任务创建为一个待领取任务。
      function promoteSubtaskToTask(item) {
        if (!item) return;
        const target =
          board.columns.find((column) => column.id === 'todo' && column.enabled) ||
          visibleColumns.value[0];
        if (!target) return;
        const now = Date.now();
        const task = {
          id: uid('task'),
          title: String(item.title || '').trim() || '未命名子任务',
          note: sanitizeNote(item.content || ''),
          remarks: sanitizeNote(item.note || ''),
          priority: 'normal',
          due: '',
          status: target.id,
          columnId: target.id,
          subtasks: [],
          predecessorIds: [],
          tags: [],
          startedAt: null,
          completedAt: null,
          pausedAt: null,
          hiddenAt: null,
          finalizedAt: null,
          deletedAt: null,
          workHours: null,
          createdAt: now,
          updatedAt: now,
        };
        board.tasks.unshift(task);
        persist();
        removeSubtask(item.id);
        showToast(`已改为「${target.title}」任务`);
      }

      // 删除子任务及其临时状态。
      function removeSubtask(id) {
        const index = taskDraft.subtasks.findIndex((item) => item.id === id);
        if (index >= 0) taskDraft.subtasks.splice(index, 1);
        delete subtaskChildDraft[id];
        delete subtaskPanels[id];
        if (subtaskChildDragParentId.value === id) onSubtaskChildDragEnd();
        onTaskFieldChange();
      }

      // 更新子任务标题。
      function onSubtaskTitleInput(item, event) {
        item.title = event && event.target ? event.target.value : '';
        onTaskFieldChange();
      }

      // 更新子任务富文本内容。
      function onSubtaskContentChange(item, html) {
        item.content = html || '';
        onTaskFieldChange();
      }

      // 统计子任务的子任务完成数量。
      function subtaskChildDone(item) {
        if (!item || !Array.isArray(item.children)) return 0;
        return item.children.filter((child) => child.done).length;
      }

      // 添加子任务的子任务。
      function addSubtaskChild(item) {
        const title = String(subtaskChildDraft[item.id] || '').trim();
        if (!title) return;
        if (!Array.isArray(item.children)) item.children = [];
        item.children.push({
          id: uid('subtask-child'),
          title,
          done: false,
          status: 'todo',
          note: '',
          remark: '',
          inReport: true,
          detailInReport: true,
        });
        subtaskChildDraft[item.id] = '';
        subtaskPanels[item.id] = { ...(subtaskPanels[item.id] || {}), childAdd: false };
        onTaskFieldChange();
      }

      // 切换子任务的子任务完成状态。
      function toggleSubtaskChild(item, child) {
        child.done = !child.done;
        child.status = child.done ? 'done' : 'todo';
        onTaskFieldChange();
      }

      // 通过状态标签更新孙任务。
      function onSubtaskChildStatusChange(item, child, status) {
        if (!child) return;
        child.status = status === 'done' || status === 'doing' ? status : 'todo';
        child.done = child.status === 'done';
        onTaskFieldChange();
      }

      // 删除子任务的子任务。
      function removeSubtaskChild(item, childId) {
        if (!Array.isArray(item.children)) return;
        item.children = item.children.filter((child) => child.id !== childId);
        if (subtaskChildDragId.value === childId) onSubtaskChildDragEnd();
        onTaskFieldChange();
      }

      // 开始拖动子任务。
      function onSubtaskDragStart(event, item) {
        subtaskDragId.value = item.id;
        subtaskDropId.value = '';
        subtaskDropAfter.value = false;
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', item.id);
        }
      }

      // 计算子任务拖放位置。
      function onSubtaskDragOver(event, item) {
        if (!subtaskDragId.value || subtaskDragId.value === item.id) return;
        const target = event.currentTarget;
        if (!target) return;
        const rect = target.getBoundingClientRect();
        subtaskDropId.value = item.id;
        subtaskDropAfter.value = event.clientY > rect.top + rect.height / 2;
      }

      // 完成子任务排序。
      function onSubtaskDrop(event, item) {
        const draggedId = subtaskDragId.value;
        if (!draggedId || draggedId === item.id) {
          onSubtaskDragEnd();
          return;
        }
        const from = taskDraft.subtasks.findIndex((entry) => entry.id === draggedId);
        if (from < 0) {
          onSubtaskDragEnd();
          return;
        }
        const [moved] = taskDraft.subtasks.splice(from, 1);
        const targetIndex = taskDraft.subtasks.findIndex((entry) => entry.id === item.id);
        if (targetIndex < 0) {
          taskDraft.subtasks.splice(from, 0, moved);
          onSubtaskDragEnd();
          return;
        }
        const insertIndex = subtaskDropAfter.value ? targetIndex + 1 : targetIndex;
        taskDraft.subtasks.splice(insertIndex, 0, moved);
        onSubtaskDragEnd();
        onTaskFieldChange();
      }

      // 清理子任务拖拽状态。
      function onSubtaskDragEnd() {
        subtaskDragId.value = '';
        subtaskDropId.value = '';
        subtaskDropAfter.value = false;
      }

      // 开始拖动子任务的子任务。
      function onSubtaskChildDragStart(event, item, child) {
        if (!item || !child) return;
        subtaskChildDragParentId.value = item.id;
        subtaskChildDragId.value = child.id;
        subtaskChildDropId.value = '';
        subtaskChildDropAfter.value = false;
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', child.id);
        }
      }

      // 计算子任务的子任务拖放位置。
      function onSubtaskChildDragOver(event, item, child) {
        if (!subtaskChildDragId.value || subtaskChildDragParentId.value !== item.id) return;
        event.preventDefault();
        event.stopPropagation();
        if (subtaskChildDragId.value === child.id) {
          subtaskChildDropId.value = '';
          return;
        }
        const target = event.currentTarget;
        if (!target) return;
        const rect = target.getBoundingClientRect();
        subtaskChildDropId.value = child.id;
        subtaskChildDropAfter.value = event.clientY > rect.top + rect.height / 2;
      }

      // 完成子任务的子任务排序。
      function onSubtaskChildDrop(event, item, child) {
        if (!subtaskChildDragId.value || subtaskChildDragParentId.value !== item.id) return;
        event.preventDefault();
        event.stopPropagation();
        const draggedId = subtaskChildDragId.value;
        if (draggedId === child.id) {
          onSubtaskChildDragEnd();
          return;
        }
        const from = item.children.findIndex((entry) => entry.id === draggedId);
        if (from < 0) {
          onSubtaskChildDragEnd();
          return;
        }
        const [moved] = item.children.splice(from, 1);
        const targetIndex = item.children.findIndex((entry) => entry.id === child.id);
        if (targetIndex < 0) {
          item.children.splice(from, 0, moved);
          onSubtaskChildDragEnd();
          return;
        }
        const insertIndex = subtaskChildDropAfter.value ? targetIndex + 1 : targetIndex;
        item.children.splice(insertIndex, 0, moved);
        onSubtaskChildDragEnd();
        onTaskFieldChange();
      }

      // 清理子任务的子任务拖拽状态。
      function onSubtaskChildDragEnd() {
        subtaskChildDragParentId.value = '';
        subtaskChildDragId.value = '';
        subtaskChildDropId.value = '';
        subtaskChildDropAfter.value = false;
      }

      // 更新备注/问题记录的富文本。
      function onTaskRemarksChange(html) {
        taskDraft.remarks = html || '';
        onTaskFieldChange();
      }

      // 打开关联前置任务弹窗。
      function openPredecessorModal() {
        predecessorSelection.value = [...taskDraft.predecessorIds];
        predecessorOpen.value = true;
      }

      // 关闭关联前置任务弹窗。
      function closePredecessorModal() {
        predecessorOpen.value = false;
        predecessorSelection.value = [];
      }

      // 切换一个前置任务的选择。
      function togglePredecessor(item) {
        const id = typeof item === 'string' ? item : item && item.taskId;
        if (!id) return;
        if (predecessorSelection.value.includes(id)) {
          predecessorSelection.value = predecessorSelection.value.filter((entry) => entry !== id);
        } else {
          predecessorSelection.value = [...predecessorSelection.value, id];
        }
      }

      // 保存前置任务关联。
      function confirmPredecessors() {
        taskDraft.predecessorIds = Array.from(new Set(predecessorSelection.value)).filter(
          (id) => id !== taskDraft.id
        );
        closePredecessorModal();
        onTaskFieldChange();
      }

      // 移除一个前置任务关联。
      function removePredecessor(id) {
        taskDraft.predecessorIds = taskDraft.predecessorIds.filter((item) => item !== id);
        onTaskFieldChange();
      }

      // 按看板顺序切换到上一个或下一个任务。
      function navigateTask(offset) {
        if (!taskDraft.id) return;
        const order = taskNavOrder.value;
        const index = order.findIndex((task) => task.id === taskDraft.id);
        if (index < 0) return;
        const target = order[index + offset];
        if (target) openTaskPage(target);
      }

      // 设置任务所属状态。
      function setTaskStatus(columnId) {
        if (!columnId || taskDraft.columnId === columnId) return;
        applyStatusLifecycle(taskDraft, columnId, Date.now());
        onTaskFieldChange();
      }

      // 设置任务优先级。
      function setTaskPriority(priority) {
        if (taskDraft.priority === priority) return;
        taskDraft.priority = priority;
        onTaskFieldChange();
      }

      // 更新人工折合工时。
      function onWorkHoursInput(event) {
        const raw = event && event.target ? event.target.value : '';
        if (raw === '') {
          taskDraft.workHours = null;
        } else {
          const value = Number(raw);
          taskDraft.workHours =
            Number.isFinite(value) && value >= 0 ? Math.round(value * 100) / 100 : null;
        }
        onTaskFieldChange();
      }

      // 把日期面板挂到 body，避免被任务侧栏的层叠上下文裁切。
      function getAntdPopupContainer() {
        return document.body;
      }

      // 设置快捷截止日期。
      function setTaskDue(kind) {
        const date = new Date();
        if (kind === 'nextMonday') {
          const offset = (date.getDay() + 6) % 7;
          date.setDate(date.getDate() + (7 - offset));
        } else {
          date.setDate(date.getDate() + Number(kind));
        }
        taskDraft.due = formatDateInput(date);
        onTaskFieldChange();
      }

      // 清除截止日期。
      function clearTaskDue() {
        if (!taskDraft.due) return;
        taskDraft.due = '';
        taskDraft.dueTime = '';
        onTaskFieldChange();
      }

      // 只清除截止时间，保留日期。
      function clearTaskTime() {
        if (!taskDraft.dueTime) return;
        taskDraft.dueTime = '';
        onTaskFieldChange();
      }

      // 同步状态迁移产生的时间戳。
      function applyStatusLifecycle(target, nextStatus, now) {
        if (!target || !nextStatus) return;
        const pausedAt = target.pausedAt;
        target.columnId = nextStatus;
        if ('status' in target) target.status = nextStatus;
        // 一回到任何状态列，就不再是「大功告成」。
        target.finalizedAt = null;
        if (nextStatus === 'doing' && !target.startedAt) {
          target.startedAt = now;
        }
        if (nextStatus === 'done') {
          if (!target.completedAt) target.completedAt = now;
        } else {
          target.completedAt = null;
        }
        if (nextStatus === 'review' || nextStatus === 'unknown') {
          if (!target.pausedAt) target.pausedAt = now;
        } else {
          if (pausedAt && target.startedAt) {
            target.startedAt += Math.max(0, now - pausedAt);
          }
          target.pausedAt = null;
        }
      }

      // 打开周报弹窗并固定本周窗口。
      function openWeeklyReport() {
        if (!window.MiWeekly) return;
        const week = window.MiWeekly.getWeekWindow();
        weeklyWeekStart.value = week.start;
        weeklyWeekLabel.value = week.label;
        weeklyOpen.value = true;
      }

      // 关闭周报弹窗，不修改任何任务数据。
      function closeWeeklyReport() {
        weeklyOpen.value = false;
      }

      // 把任务草稿写回看板任务对象。
      function applyTaskDraftToBoard() {
        const title = taskDraft.title.trim();
        if (!title) return null;
        const now = Date.now();
        const subtasks = taskDraft.subtasks
          .map(subtaskSnapshot)
          .filter((item) => item.title);
        const predecessorIds = Array.from(new Set(taskDraft.predecessorIds)).filter(
          (id) => id !== taskDraft.id
        );
        const remarks = sanitizeNote(taskDraft.remarks || '');
        const tags = Array.from(new Set(taskDraft.tags || [])).filter((tagId) =>
          board.tags.some((tag) => tag.id === tagId)
        );
        let task = taskDraft.id
          ? board.tasks.find((item) => item.id === taskDraft.id)
          : null;

        if (!task) {
          const fallbackColumn = visibleColumns.value[0] || board.columns[0];
          task = {
            id: taskDraft.id || uid('task'),
            title,
            note: sanitizeNote(taskDraft.note.trim()),
            remarks,
            priority: taskDraft.priority,
            due: taskDraft.due,
            dueTime: taskDraft.dueTime || '',
            status: taskDraft.columnId || (fallbackColumn ? fallbackColumn.id : ''),
            columnId: taskDraft.columnId || (fallbackColumn ? fallbackColumn.id : ''),
            subtasks,
            predecessorIds,
            tags,
            startedAt: taskDraft.startedAt ?? null,
            completedAt: taskDraft.completedAt ?? null,
            pausedAt: taskDraft.pausedAt ?? null,
            hiddenAt: taskDraft.hiddenAt ?? null,
            finalizedAt: taskDraft.finalizedAt ?? null,
            deletedAt: taskDraft.deletedAt ?? null,
            workHours: taskDraft.workHours == null ? null : taskDraft.workHours,
            createdAt: taskDraft.createdAt || now,
            updatedAt: now,
          };
          board.tasks.unshift(task);
          taskDraft.id = task.id;
          taskDraft.createdAt = task.createdAt;
        } else {
          task.title = title;
          task.note = sanitizeNote(taskDraft.note.trim());
          task.remarks = remarks;
          task.priority = taskDraft.priority;
          task.due = taskDraft.due;
          task.dueTime = taskDraft.dueTime || '';
          task.status = taskDraft.columnId || task.columnId;
          task.columnId = taskDraft.columnId || task.columnId;
          task.subtasks = subtasks;
          task.predecessorIds = predecessorIds;
          task.tags = tags;
          task.startedAt = taskDraft.startedAt ?? task.startedAt ?? null;
          task.completedAt = taskDraft.completedAt ?? null;
          task.pausedAt = taskDraft.pausedAt ?? null;
          task.hiddenAt = taskDraft.hiddenAt ?? null;
          task.finalizedAt = taskDraft.finalizedAt ?? null;
          task.deletedAt = taskDraft.deletedAt ?? null;
          task.workHours = taskDraft.workHours == null ? null : taskDraft.workHours;
          task.updatedAt = now;
        }
        taskDraft.updatedAt = now;
        return task;
      }

      // 保存当前任务草稿。
      async function saveTaskDraft() {
        clearTaskSaveTimer();
        if (view.value !== 'task') return false;
        const title = taskDraft.title.trim();
        if (!title) {
          taskPageError.value = '请输入任务标题';
          taskPageSaved.value = false;
          return false;
        }
        if (saveInFlight) {
          saveQueued = true;
          return false;
        }

        saveInFlight = true;
        taskPageSaving.value = true;
        const version = draftVersion;
        applyTaskDraftToBoard();
        activeSavePromise = persist();
        const ok = await activeSavePromise;
        activeSavePromise = null;
        saveInFlight = false;
        taskPageSaving.value = false;

        if (ok) {
          taskPageError.value = '';
          if (version === draftVersion) {
            taskDirty.value = false;
            taskPageSaved.value = true;
          }
        } else {
          taskPageError.value = '保存失败，请重试';
          taskPageSaved.value = false;
        }

        if (saveQueued || (ok && version !== draftVersion)) {
          saveQueued = false;
          if (taskDirty.value) scheduleTaskSave(0);
        }
        return ok;
      }

      // 立即保存任务并等待完成。
      async function flushTaskDraft() {
        clearTaskSaveTimer();
        if (saveInFlight && activeSavePromise) await activeSavePromise;
        if (taskDirty.value && taskDraft.title.trim()) return saveTaskDraft();
        return true;
      }

      // 从任务页软删除当前任务，保留历史数据。
      async function deleteTaskFromPage() {
        if (!taskDraft.id) {
          await leaveTaskPage('board');
          return;
        }
        const id = taskDraft.id;
        clearTaskSaveTimer();
        if (saveInFlight && activeSavePromise) await activeSavePromise;
        const task = board.tasks.find((item) => item.id === id);
        if (task) {
          const now = Date.now();
          task.deletedAt = now;
          task.updatedAt = now;
        }
        await persist();
        view.value = 'board';
        boardClock.value = Date.now();
        resetTaskDraft();
      }

      // 打开全局搜索弹窗。
      function openPalette() {
        if (ask.open || quickOpen.value || predecessorOpen.value || deleteCrashing.value) return;
        cancelDeleteHold();
        paletteOpen.value = true;
      }

      // 处理全局搜索结果。
      function onPaletteSelect(item) {
        if (!item) return;
        if (item.kind === 'task') {
          const task = board.tasks.find((entry) => entry.id === item.taskId);
          if (task) openTaskPage(task);
          return;
        }
        if (item.action === 'new') {
          quickAdd();
        } else if (item.action === 'settings') {
          switchView('settings');
        } else if (item.action === 'board') {
          switchView('board');
        }
      }

      // 最小化工作台窗口。
      function minimizeWindow() {
        api.minimizeWorkbench();
      }

      // 最大化或还原工作台窗口。
      function toggleMaximize() {
        api.toggleWorkbenchMaximize();
      }

      // 关闭工作台窗口。
      async function closeWindow() {
        if (view.value === 'task') {
          const ok = await leaveTaskPage('board');
          if (!ok) return;
        }
        api.closeWorkbench();
      }

      // 获取第一个启用的状态列。
      function firstEnabledColumn(excludeId) {
        return (
          board.columns.find(
            (column) => column.enabled && column.id !== excludeId && column.id === 'todo'
          ) ||
          board.columns.find((column) => column.enabled && column.id !== excludeId) ||
          null
        );
      }

      // 把源状态中的任务迁移到目标状态。
      function moveTasksFrom(columnId) {
        const target = firstEnabledColumn(columnId);
        if (!target) return null;
        for (const task of board.tasks) {
          if (task.columnId !== columnId) continue;
          task.columnId = target.id;
          task.updatedAt = Date.now();
        }
        return target;
      }

      // 切换状态列显示或隐藏。
      // 判断看板开关是否禁用。
      function columnToggleDisabled(column) {
        if (!column) return true;
        if (column.id === FIXED_COLUMN_ID) return true;
        if (column.enabled) return visibleColumns.value.length <= 1;
        return visibleColumns.value.length >= MAX_VISIBLE_COLUMNS;
      }

      // 返回看板开关的提示文案。
      function columnToggleTitle(column) {
        if (!column) return '';
        if (column.id === FIXED_COLUMN_ID) return '「待办」为固定看板，不能隐藏';
        if (!column.enabled && visibleColumns.value.length >= MAX_VISIBLE_COLUMNS) {
          return `最多同时显示 ${MAX_VISIBLE_COLUMNS} 个看板`;
        }
        if (column.enabled && visibleColumns.value.length <= 1) return '至少保留一个任务区';
        return '';
      }

      // 切换看板显示状态。
      function toggleColumn(column, event) {
        if (!column) return;
        if (column.id === FIXED_COLUMN_ID) {
          settingsNotice.value = '「待办」为固定看板，不能隐藏。';
          if (event && event.target) event.target.checked = true;
          return;
        }
        if (column.enabled) {
          if (visibleColumns.value.length <= 1) {
            settingsNotice.value = '至少保留一个任务区。';
            if (event && event.target) event.target.checked = true;
            return;
          }
          const count = columnTaskCount(column);
          if (count > 0) {
            const target =
              board.columns.find(
                (item) => item.enabled && item.id !== column.id && item.id === 'todo'
              ) || board.columns.find((item) => item.enabled && item.id !== column.id);
            ask.title = '隐藏这个任务区？';
            ask.message = `「${column.title}」中还有 ${count} 个任务，隐藏后这些任务会移到「${target.title}」。`;
            ask.confirmText = '隐藏';
            ask.kind = 'hide';
            ask.columnId = column.id;
            ask.open = true;
            if (event && event.target) event.target.checked = true;
            return;
          }
          column.enabled = false;
          persist();
          return;
        }
        if (visibleColumns.value.length >= MAX_VISIBLE_COLUMNS) {
          settingsNotice.value = `最多同时显示 ${MAX_VISIBLE_COLUMNS} 个看板，请先隐藏其他看板。`;
          if (event && event.target) event.target.checked = false;
          return;
        }
        column.enabled = true;
        settingsNotice.value = '';
        persist();
      }

      // 重命名状态列。
      function renameColumn(column, event) {
        if (column && column.id === FIXED_COLUMN_ID) {
          event.target.value = '待办';
          settingsNotice.value = '「待办」为固定看板，不能改名。';
          return;
        }
        const value = String(event.target.value || '')
          .trim()
          .replace(/\s+/g, ' ')
          .slice(0, 24);
        if (!value) {
          event.target.value = column.title;
          settingsNotice.value = '状态名称不能为空。';
          return;
        }
        if (board.columns.some((item) => item.id !== column.id && item.title === value)) {
          event.target.value = column.title;
          settingsNotice.value = '已经有同名状态了。';
          return;
        }
        if (value === column.title) return;
        column.title = value;
        settingsNotice.value = '';
        persist();
      }

      // 调整状态列顺序。
      function moveColumn(column, direction) {
        const index = board.columns.indexOf(column);
        const target = index + direction;
        if (index < 0 || target < 0 || target >= board.columns.length) return;
        const [moved] = board.columns.splice(index, 1);
        board.columns.splice(target, 0, moved);
        persist();
      }

      // 新增自定义状态列。
      function addColumn() {
        const title = newColumnTitle.value.trim().replace(/\s+/g, ' ').slice(0, 24);
        if (!title) {
          customError.value = '请输入状态名称';
          return;
        }
        if (board.columns.length >= MAX_COLUMNS) {
          customError.value = `最多支持 ${MAX_COLUMNS} 个状态`;
          return;
        }
        if (visibleColumns.value.length >= MAX_VISIBLE_COLUMNS) {
          customError.value = `最多同时显示 ${MAX_VISIBLE_COLUMNS} 个看板，请先隐藏其他看板`;
          return;
        }
        if (board.columns.some((column) => column.title === title)) {
          customError.value = '已经有同名状态了';
          return;
        }
        board.columns.push({ id: uid('status'), title, enabled: true });
        newColumnTitle.value = '';
        customError.value = '';
        settingsNotice.value = `已添加「${title}」。`;
        persist();
      }

      // 返回模板允许启用的内置看板。
      function presetColumns(preset) {
        if (preset === 'all') return new Set(ALL_PRESET_COLUMNS);
        return new Set(preset === 'clerical' ? CLERICAL_COLUMNS : PROGRAMMER_COLUMNS);
      }

      // 请求应用状态模板。
      function askPreset(preset) {
        const allowed = presetColumns(preset);
        const hidden = board.columns.filter(
          (column) => isBuiltin(column.id) && column.enabled && !allowed.has(column.id)
        );
        const count = hidden.reduce((sum, column) => sum + columnTaskCount(column), 0);
        if (!hidden.length || !count) {
          commitPreset(preset);
          return;
        }
        const target =
          board.columns.find((column) => column.id === 'todo' && allowed.has(column.id)) ||
          board.columns.find((column) => column.enabled && !hidden.includes(column)) ||
          board.columns[0];
        ask.title = '应用这个模板？';
        ask.message = `有 ${count} 个任务所在的区域会被隐藏，这些任务会移到「${target.title}」。`;
        ask.confirmText = '应用模板';
        ask.kind = 'preset';
        ask.preset = preset;
        ask.open = true;
      }

      // 执行状态模板切换。
      function commitPreset(preset) {
        const allowed = presetColumns(preset);
        for (const column of board.columns) {
          if (isBuiltin(column.id)) column.enabled = allowed.has(column.id);
        }
        const todo = board.columns.find((column) => column.id === FIXED_COLUMN_ID);
        if (todo) todo.enabled = true;
        for (const column of board.columns) {
          if (visibleColumns.value.length <= MAX_VISIBLE_COLUMNS) break;
          if (column.id !== FIXED_COLUMN_ID && column.enabled && !isBuiltin(column.id)) {
            column.enabled = false;
          }
        }
        if (!board.columns.some((column) => column.enabled)) {
          const fallback = todo || board.columns[0];
          fallback.enabled = true;
        }
        const target = firstEnabledColumn('');
        if (target) {
          for (const task of board.tasks) {
            const column = board.columns.find((item) => item.id === task.columnId);
            if (!column || !column.enabled) {
              task.columnId = target.id;
              task.updatedAt = Date.now();
            }
          }
        }
        settingsNotice.value =
          preset === 'all'
            ? '已启用核心 7 个状态。'
            : `已应用${preset === 'clerical' ? '文职' : '程序员'}模板。`;
        persist();
      }

      // 应用状态模板。
      function applyPreset(preset) {
        settingsNotice.value = '';
        customError.value = '';
        askPreset(preset);
      }

      // 请求删除自定义状态。
      function deleteColumn(column) {
        if (isBuiltin(column.id)) return;
        if (column.enabled && visibleColumns.value.length <= 1) {
          settingsNotice.value = '至少保留一个任务区。';
          return;
        }
        const count = columnTaskCount(column);
        if (count > 0) {
          const target =
            board.columns.find(
              (item) => item.enabled && item.id !== column.id && item.id === 'todo'
            ) || board.columns.find((item) => item.enabled && item.id !== column.id);
          ask.title = '删除这个状态？';
          ask.message = `「${column.title}」中还有 ${count} 个任务，删除后这些任务会移到「${target.title}」。`;
          ask.confirmText = '删除状态';
          ask.kind = 'delete';
          ask.columnId = column.id;
          ask.open = true;
        } else {
          removeColumn(column.id);
          settingsNotice.value = `已删除「${column.title}」。`;
          persist();
        }
      }

      // 执行删除自定义状态。
      function removeColumn(columnId) {
        const index = board.columns.findIndex((column) => column.id === columnId);
        if (index < 0) return;
        board.columns.splice(index, 1);
        moveTasksFrom(columnId);
      }

      // 打开回收站任务彻底删除确认框。
      function askPurgeTask(task) {
        if (!task || !task.deletedAt) return;
        ask.open = true;
        ask.kind = 'purge';
        ask.taskId = task.id;
        ask.title = '彻底删除这个任务？';
        ask.message = `「${task.title || '未命名任务'}」将从本地数据库永久删除，无法恢复。`;
        ask.confirmText = '彻底删除';
      }

      // 把回收站任务恢复到删除时的看板；原看板不可用时回到固定「待办」。
      function restoreDeletedTask(task) {
        if (!task || !task.deletedAt) return;
        const original = board.columns.find((column) => column.id === task.columnId);
        const target =
          (original && original.enabled ? original : null) ||
          board.columns.find((column) => column.id === FIXED_COLUMN_ID && column.enabled) ||
          visibleColumns.value[0];
        if (!target) return;
        const fallback = !original || !original.enabled;
        task.columnId = target.id;
        task.status = target.id;
        task.deletedAt = null;
        task.hiddenAt = null;
        task.finalizedAt = null;
        task.updatedAt = Date.now();
        persist();
        showToast(
          fallback
            ? `原看板不可用，已恢复到「${target.title}」`
            : `已恢复到「${target.title}」`
        );
      }

      // 物理删除回收站中的任务。
      function purgeDeletedTask(taskId) {
        const index = board.tasks.findIndex((task) => task.id === taskId && task.deletedAt);
        if (index < 0) return false;
        board.tasks.splice(index, 1);
        persist();
        return true;
      }

      // 从回收站把卡片装入弹弓。
      function loadSlingTask(task) {
        if (!task || !task.deletedAt || sling.flying) return;
        if (sling.queue.includes(task.id)) return;
        sling.queue.push(task.id);
        sling.pullX = 0;
        sling.pullY = 0;
      }

      // 开始拖动回收站卡片。
      function onRecycleDragStart(task, event) {
        if (!task || !event.dataTransfer) return;
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/x-mimoon-task', task.id);
        event.dataTransfer.setData('text/plain', task.id);
      }

      // 拖动卡片经过弹弓区域。
      function onSlingDragOver(event) {
        if (sling.flying) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
        sling.over = true;
      }

      // 离开弹弓区域时取消高亮。
      function onSlingDragLeave(event) {
        if (event.currentTarget && event.currentTarget.contains(event.relatedTarget)) return;
        sling.over = false;
      }

      // 把回收站卡片放入弹弓。
      function onSlingDrop(event) {
        sling.over = false;
        const id =
          event.dataTransfer &&
          (event.dataTransfer.getData('text/x-mimoon-task') ||
            event.dataTransfer.getData('text/plain'));
        const task = board.tasks.find((entry) => entry.id === id && entry.deletedAt);
        if (task) loadSlingTask(task);
      }

      // 清理弹弓拖动监听。
      function detachSlingDrag() {
        window.removeEventListener('pointermove', onSlingPointerMove);
        window.removeEventListener('pointerup', onSlingPointerUp);
        window.removeEventListener('pointercancel', onSlingPointerCancel);
        slingDrag = null;
        sling.dragging = false;
      }

      // 开始拉动弹丸卡片。
      function startSlingDrag(event) {
        if (!slingActiveTask.value || sling.flying || event.button !== 0) return;
        const stage = slingStage.value;
        if (!stage) return;
        const rect = stage.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        event.preventDefault();
        sling.dragging = true;
        slingDrag = {
          startX: event.clientX,
          startY: event.clientY,
          width: rect.width,
          height: rect.height,
        };
        window.addEventListener('pointermove', onSlingPointerMove);
        window.addEventListener('pointerup', onSlingPointerUp);
        window.addEventListener('pointercancel', onSlingPointerCancel);
      }

      // 更新弹弓拉动位移。
      function onSlingPointerMove(event) {
        if (!slingDrag) return;
        const x = ((event.clientX - slingDrag.startX) / slingDrag.width) * 100;
        const y = ((event.clientY - slingDrag.startY) / slingDrag.height) * 100;
        sling.pullX = Math.max(-15, Math.min(15, x));
        sling.pullY = Math.max(-6, Math.min(5, y));
      }

      // 松开弹弓：回弹或发射。
      function onSlingPointerUp() {
        if (!slingDrag) return;
        detachSlingDrag();
        if (!slingActiveTask.value) return;
        if (Math.hypot(sling.pullX, sling.pullY) < 5) {
          sling.pullX = 0;
          sling.pullY = 0;
          return;
        }
        launchSling();
      }

      // 取消拉动时回弹。
      function onSlingPointerCancel() {
        detachSlingDrag();
        sling.pullX = 0;
        sling.pullY = 0;
      }

      // 发射当前卡片，动画结束后物理删除。
      function launchSling() {
        const task = slingActiveTask.value;
        if (!task || sling.flying) return;
        const id = task.id;
        sling.flying = true;
        sling.launchX = 50 - sling.pullX * 7;
        sling.launchY = 84 - sling.pullY * 8;
        if (slingTimer) window.clearTimeout(slingTimer);
        slingTimer = window.setTimeout(() => {
          slingTimer = 0;
          const removed = purgeDeletedTask(id);
          sling.queue = sling.queue.filter((entry) => entry !== id);
          sling.flying = false;
          sling.pullX = 0;
          sling.pullY = 0;
          sling.launchX = 50;
          sling.launchY = 84;
          if (removed) showToast('任务已彻底删除');
        }, 680);
      }

      // 退回发射区里的全部卡片。
      function cancelSlingAll() {
        if (sling.flying) return;
        detachSlingDrag();
        if (slingTimer) {
          window.clearTimeout(slingTimer);
          slingTimer = 0;
        }
        sling.queue = [];
        sling.pullX = 0;
        sling.pullY = 0;
        sling.over = false;
        showToast('卡片已退回回收站');
      }

      // 执行确认框中的操作。
      function confirmAsk() {
        const kind = ask.kind;
        const columnId = ask.columnId;
        const preset = ask.preset;
        const taskId = ask.taskId;
        closeAsk();
        if (kind === 'purge') {
          if (purgeDeletedTask(taskId)) showToast('任务已彻底删除');
          return;
        }
        if (kind === 'hide') {
          const column = board.columns.find((item) => item.id === columnId);
          if (!column || !column.enabled) return;
          if (visibleColumns.value.length <= 1) return;
          column.enabled = false;
          moveTasksFrom(columnId);
          settingsNotice.value = `已隐藏「${column.title}」。`;
        } else if (kind === 'delete') {
          const column = board.columns.find((item) => item.id === columnId);
          if (!column) return;
          removeColumn(columnId);
          settingsNotice.value = `已删除「${column.title}」。`;
        } else if (kind === 'preset') {
          commitPreset(preset);
          return;
        }
        persist();
      }

      // 取消当前确认框。
      function cancelAsk() {
        closeAsk();
      }

      // 关闭确认框并清空内容。
      function closeAsk() {
        ask.open = false;
        ask.title = '';
        ask.message = '';
        ask.confirmText = '确认';
        ask.kind = '';
        ask.columnId = '';
        ask.preset = '';
        ask.taskId = '';
      }

      // 处理工作台全局快捷键。
      function onWindowKeydown(event) {
        if (taskMenu.open) {
          if (event.key === 'Escape') {
            event.preventDefault();
            closeTaskContextMenu();
          }
          return;
        }

        if (predecessorOpen.value) {
          if (event.key === 'Escape') {
            event.preventDefault();
            closePredecessorModal();
          }
          return;
        }

        if (quickOpen.value) {
          if (event.key === 'Escape') {
            event.preventDefault();
            closeQuickCreate();
          }
          return;
        }

        if (
          (event.ctrlKey || event.metaKey) &&
          !event.altKey &&
          !event.shiftKey &&
          event.key.toLowerCase() === 'k'
        ) {
          event.preventDefault();
          if (paletteOpen.value) {
            paletteOpen.value = false;
            return;
          }
          // 全局搜索窗由主进程注册 Ctrl+K；注册失败时这里兜底打开同一个窗口。
          if (api.openSearch) {
            api.openSearch();
            return;
          }
          openPalette();
          return;
        }

        if (paletteOpen.value) return;

        if (view.value === 'task') {
          if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
            event.preventDefault();
            saveTaskDraft();
            return;
          }
          if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
            const target = event.target;
            const editing =
              target &&
              (target.isContentEditable ||
                ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
            if (editing) return;
            event.preventDefault();
            finishTaskPage();
            return;
          }
          if (event.key === 'Escape') {
            if (deleteCrashing.value) return;
            if (deleteHoldActive.value) {
              cancelDeleteHold();
              return;
            }
            leaveTaskPage(taskOrigin.value);
            return;
          }
        }

        if (event.key !== 'Escape') return;
        if (paletteOpen.value) return;
        if (ask.open) {
          cancelAsk();
          return;
        }
        if (view.value === 'settings') switchView('board');
      }

      // 初始化页面数据、外观和窗口事件。
      onMounted(async () => {
        api.onNoteChanged((snapshot) => applyNoteSnapshot(snapshot));
        api.onWorkbenchTaskPatch((patch) => applyRemoteTaskPatch(patch));
        api.onWorkbenchTaskCreated((task) => applyCreatedTask(task));
        api.onWorkbenchOpenTask((payload) => queueOpenTaskFromNote(payload && payload.taskId));
        api.onWorkbenchQuickCreate(() => {
          openQuickCreateFromMenu();
        });

        await loadBoard();
        applyAppearance();
        try {
          const pendingQuick = await api.takePendingWorkbenchQuickCreate();
          if (pendingQuick) await openQuickCreateFromMenu();
        } catch {}
        if (quickCreatePending) {
          quickCreatePending = false;
          await openQuickCreateFromMenu();
        }
        try {
          applyNoteSnapshot(await api.getNoteState());
        } catch (error) {
          console.error('load note state failed', error);
        }
        try {
          const pendingTaskId = await api.takePendingWorkbenchTask();
          if (pendingTaskId) queueOpenTaskFromNote(pendingTaskId);
        } catch {}
        if (notePendingTaskId) {
          const pending = notePendingTaskId;
          notePendingTaskId = '';
          queueOpenTaskFromNote(pending);
        }
        unwatchSystem = window.MiTheme.onSystemChange(() => {
          if (appearance.mode === 'system') applyAppearance();
        });

        try {
          const windowState = await api.getWorkbenchWindowState();
          maximized.value = Boolean(windowState && windowState.maximized);
        } catch {}
        api.onWorkbenchWindowState((next) => {
          maximized.value = Boolean(next && next.maximized);
        });

        window.addEventListener('keydown', onWindowKeydown);
        window.addEventListener('blur', onWindowBlur);
        boardClockTimer = window.setInterval(() => {
          if (view.value === 'board') boardClock.value = Date.now();
        }, 30000);
      });

      // 卸载时清理定时器、事件监听和系统订阅。
      onBeforeUnmount(() => {
        cancelDeleteHold(true);
        clearSubtaskDeleteAnimation();
        clearTaskSaveTimer();
        closeSubtaskMenu();
        detachSlingDrag();
        if (slingTimer) window.clearTimeout(slingTimer);
        unbindTaskMenuListeners();
        if (noteSettingsTimer) {
          window.clearTimeout(noteSettingsTimer);
          noteSettingsTimer = 0;
        }
        if (toastTimer) {
          window.clearTimeout(toastTimer);
          toastTimer = 0;
        }
        if (springTapTimer) {
          window.clearTimeout(springTapTimer);
          springTapTimer = 0;
        }
        if (unwatchSystem) unwatchSystem();
        if (boardClockTimer) {
          window.clearInterval(boardClockTimer);
          boardClockTimer = 0;
        }
        window.removeEventListener('keydown', onWindowKeydown);
        window.removeEventListener('blur', onWindowBlur);
      });

      return {
        board,
        appearance,
        appearanceModes,
        backgroundPresets,
        antdReady,
        antdLocale,
        antdTheme,
        dueDayjs,
        settingsSections,
        settingsSection,
        solidSwatches,
        loading,
        fatalError,
        saveError,
        dataBusy,
        dataNotice,
        dataNoticeError,
        importPreview,
        importPreviewDate,
        exportTasks,
        pickImport,
        applyImport,
        cancelImport,
        view,
        taskOrigin,
        allQuery,
        allSortKey,
        allSortDir,
        weeklyOpen,
        weeklyWeekStart,
        weeklyWeekLabel,
        activeNavIndex,
        taskMenu,
        subtaskMenu,
        note,
        noteSkins,
        noteSizePresets,
        menuTaskPinned,
        isNotePinned,
        toggleNotePin,
        onMenuTogglePin,
        onMenuOpenNote,
        onNoteSizeInput,
        onNoteSizeCommit,
        onNoteOpacityInput,
        onNoteOpacityCommit,
        applyNoteSizePreset,
        setNoteSkin,
        setNoteFlag,
        openNoteWindow,
        toast,
        paletteOpen,
        quickOpen,
        quickSaving,
        quickError,
        quickDraft,
        quickTitleInput,
        maximized,
        draggedId,
        dragOverColumn,
        trophyOver,
        achievedOpen,
        achievedTasks,
        onTrophyDragOver,
        onTrophyDragLeave,
        onTrophyDrop,
        toggleAchievedPanel,
        restoreAchievedTask,
        achievedDate,
        taskDraft,
        taskPageError,
        taskSubtaskProgress,
        taskPredecessors,
        previousTask,
        nextTask,
        taskSubtaskDraft,
        taskSubtaskInput,
        subtaskChildDraft,
        subtaskDragId,
        subtaskDropId,
        subtaskDropAfter,
        subtaskDeletingId,
        subtaskDeleteCrashing,
        subtaskDeleteProgress,
        subtaskDeleteParticles,
        subtaskChildDragParentId,
        subtaskChildDragId,
        subtaskChildDropId,
        subtaskChildDropAfter,
        predecessorOpen,
        predecessorSelection,
        springingAction,
        predecessorPaletteItems,
        deleteHoldActive,
        deleteCrashing,
        deleteParticles,
        deleteActionRef,
        taskTitleInput,
        menuTask,
        menuStatuses,
        menuWorkHoursText,
        menuPauseDisabled,
        isNewTask,
        taskSaveLabel,
        taskBackLabel,
        allTaskRows,
        deletedTasks,
        recycleColumns,
        availableDeletedTasks,
        sling,
        slingStage,
        slingActiveTask,
        slingStackTasks,
        slingStackStyle,
        slingArrowStyle,
        slingCardStyle,
        onRecycleDragStart,
        onSlingDragOver,
        onSlingDragLeave,
        onSlingDrop,
        startSlingDrag,
        cancelSlingAll,
        settingsNotice,
        newColumnTitle,
        customError,
        newTagTitle,
        tagError,
        ask,
        visibleColumns,
        stats,
        paletteItems,
        presets: PRESETS,
        icon,
        accentFor,
        priorityLabel,
        accentForColumn,
        isBuiltinTag,
        tagAccent,
        toggleTaskTag,
        addTag,
        removeTag,
        columnTitle,
        tagTitle,
        formatDue,
        taskWorkHoursText,
        taskPaused,
        isOverdue,
        formatTime,
        formatTableTime,
        toggleAllSort,
        openWeeklyReport,
        closeWeeklyReport,
        openTaskContextMenu,
        closeTaskContextMenu,
        onTaskAuxClick,
        onMenuStatus,
        onMenuPriority,
        onMenuTogglePause,
        onMenuAdjustWorkHours,
        onMenuResetWorkHours,
        onMenuDelete,
        columnTasks,
        columnTaskCount,
        isBuiltin,
        loadBoard,
        switchView,
        quickAdd,
        openQuickCreate,
        closeQuickCreate,
        createQuickTask,
        onDragStart,
        onDragEnd,
        onColumnDragOver,
        onColumnDragLeave,
        onColumnDrop,
        openTaskPage,
        openTaskFromBi,
        leaveTaskPage,
        finishTaskPage,
        startDeleteHold,
        endDeleteHold,
        cancelDeleteHold,
        onDeleteKeydown,
        onDeleteKeyup,
        onTaskFieldChange,
        onTaskNoteChange,
        onTaskRemarksChange,
        notePreview,
        addSubtask,
        toggleSubtask,
        removeSubtask,
        onSubtaskTitleInput,
        onSubtaskStatusChange,
        openSubtaskMenu,
        convertSubtaskFromMenu,
        onSubtaskContentChange,
        isSubtaskPanelOpen,
        toggleSubtaskPanel,
        subtaskContentPreview,
        subtaskBodyVisible,
        subtaskChildDone,
        addSubtaskChild,
        toggleSubtaskChild,
        onSubtaskChildStatusChange,
        removeSubtaskChild,
        startSubtaskDelete,
        endSubtaskDelete,
        cancelSubtaskDelete,
        onSubtaskDeleteKeydown,
        onSubtaskDeleteKeyup,
        onSubtaskDragStart,
        onSubtaskDragOver,
        onSubtaskDrop,
        onSubtaskDragEnd,
        onSubtaskChildDragStart,
        onSubtaskChildDragOver,
        onSubtaskChildDrop,
        onSubtaskChildDragEnd,
        openPredecessorModal,
        springTap,
        closePredecessorModal,
        togglePredecessor,
        confirmPredecessors,
        removePredecessor,
        setAppearanceMode,
        setAppearanceBackground,
        onSolidColorInput,
        onSolidColorChange,
        setSolidColor,
        navigateTask,
        setTaskStatus,
        setTaskPriority,
        onWorkHoursInput,
        setTaskDue,
        clearTaskDue,
        clearTaskTime,
        getAntdPopupContainer,
        deleteTaskFromPage,
        openPalette,
        onPaletteSelect,
        minimizeWindow,
        toggleMaximize,
        closeWindow,
        toggleColumn,
        columnToggleDisabled,
        columnToggleTitle,
        renameColumn,
        moveColumn,
        addColumn,
        applyPreset,
        deleteColumn,
        confirmAsk,
        cancelAsk,
        askPurgeTask,
        restoreDeletedTask,
      };
    },
  };

  window.MiWorkbenchView = WorkbenchView;
})();
