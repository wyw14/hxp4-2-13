import './styles.css';
import { GameState, HexCoord, HexType } from './types';
import { HexGridRenderer } from './hexGrid';
import { createGame, getGame, extendMycelium, undoMove, resetGame, findPath, createDailyChallengeGame, getDailyChallengeInfo, DailyChallengeInfo } from './api';
import { coordKey, findPathAStar, PixelCoord } from './hexUtils';

type MessageType = 'info' | 'success' | 'error';

interface GameUI {
  hexContainer: HTMLElement;
  panelContainer: HTMLElement;
}

interface DailyBestRecord {
  date: string;
  bestSteps: number | null;
}

const DAILY_BEST_KEY = 'fungi_daily_best';

function getTodayDate(): string {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function loadDailyBest(): DailyBestRecord {
  try {
    const raw = localStorage.getItem(DAILY_BEST_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DailyBestRecord;
      if (parsed.date === getTodayDate()) {
        return parsed;
      }
    }
  } catch {
  }
  return { date: getTodayDate(), bestSteps: null };
}

function saveDailyBest(steps: number): void {
  const record = loadDailyBest();
  if (record.bestSteps === null || steps < record.bestSteps) {
    record.bestSteps = steps;
    record.date = getTodayDate();
    localStorage.setItem(DAILY_BEST_KEY, JSON.stringify(record));
  }
}

export class FungiGame {
  private ui: GameUI;
  private gameState: GameState | null = null;
  private hexGrid: HexGridRenderer;
  private selectedLevel = 1;
  private message: { text: string; type: MessageType } | null = null;
  private tooltipEl: HTMLElement | null = null;
  private messageTimeout: any = null;
  private isProcessing = false;
  private previewPathCoord: HexCoord | null = null;
  private isDailyChallenge = false;
  private dailyChallengeInfo: DailyChallengeInfo | null = null;
  private dailyBest: DailyBestRecord = loadDailyBest();

  constructor() {
    const hexContainer = document.getElementById('hex-container')!;
    const panelContainer = document.getElementById('panel-container')!;

    this.ui = { hexContainer, panelContainer };

    this.hexGrid = new HexGridRenderer({
      container: hexContainer,
      size: 38,
      onCellClick: (coord) => this.handleCellClick(coord),
      onCellHover: (coord, pixel) => this.handleCellHover(coord, pixel),
    });

    this.initUI();
  }

  private initUI(): void {
    this.renderPanel();
    this.startNewGame(this.selectedLevel);
  }

  private renderPanel(): void {
    this.ui.panelContainer.innerHTML = '';

    const header = document.createElement('div');
    header.className = 'app-header';
    header.innerHTML = `
      <h1>🍄 真菌网络扩增</h1>
      <div class="subtitle">用最少步数连接所有腐木营养源</div>
    `;
    document.getElementById('app-header')!.innerHTML = '';
    document.getElementById('app-header')!.appendChild(header);

    const levelSection = this.createLevelSection();
    this.ui.panelContainer.appendChild(levelSection);

    if (this.message) {
      const msgBox = document.createElement('div');
      msgBox.className = `message-box message-${this.message.type}`;
      msgBox.textContent = this.message.text;
      this.ui.panelContainer.appendChild(msgBox);
    }

    if (this.gameState) {
      const statsSection = this.createStatsSection();
      this.ui.panelContainer.appendChild(statsSection);

      const controlsSection = this.createControlsSection();
      this.ui.panelContainer.appendChild(controlsSection);

      const legendSection = this.createLegendSection();
      this.ui.panelContainer.appendChild(legendSection);
    }

    if (this.gameState?.status === 'won') {
      this.showWinModal();
    }
  }

  private createLevelSection(): HTMLElement {
    const section = document.createElement('div');
    section.innerHTML = `<div class="section-title">游戏模式</div>`;

    const dailyBtn = document.createElement('button');
    dailyBtn.className = `btn ${this.isDailyChallenge ? 'btn-primary' : 'btn-secondary'}`;
    dailyBtn.style.width = '100%';
    dailyBtn.style.marginBottom = '12px';
    const today = getTodayDate();
    const bestDisplay = this.dailyBest.bestSteps !== null ? `最佳: ${this.dailyBest.bestSteps}步` : '尚未完成';
    dailyBtn.innerHTML = `📅 每日挑战 (${today}) • ${bestDisplay}`;
    dailyBtn.onclick = () => {
      this.startDailyChallenge();
    };
    section.appendChild(dailyBtn);

    const subTitle = document.createElement('div');
    subTitle.className = 'section-title';
    subTitle.style.marginTop = '16px';
    subTitle.textContent = '选择关卡';
    section.appendChild(subTitle);

    const levelSelector = document.createElement('div');
    levelSelector.className = 'level-selector';

    for (let i = 1; i <= 5; i++) {
      const btn = document.createElement('button');
      btn.className = `level-btn${!this.isDailyChallenge && i === this.selectedLevel ? ' active' : ''}`;
      btn.textContent = String(i);
      btn.onclick = () => {
        this.isDailyChallenge = false;
        this.selectedLevel = i;
        this.startNewGame(i);
      };
      levelSelector.appendChild(btn);
    }

    section.appendChild(levelSelector);
    return section;
  }

  private createStatsSection(): HTMLElement {
    const section = document.createElement('div');

    if (this.isDailyChallenge) {
      section.innerHTML = `<div class="section-title">📅 每日挑战进度</div>`;
    } else {
      section.innerHTML = `<div class="section-title">游戏进度</div>`;
    }

    const grid = document.createElement('div');
    grid.className = 'stats-grid';

    const progress = this.gameState!.nutrients.length > 0
      ? (this.gameState!.connectedNutrients.length / this.gameState!.nutrients.length) * 100
      : 0;

    const stepsRatio = this.gameState!.steps / Math.max(1, this.gameState!.optimalSteps);
    let stepsClass = '';
    if (stepsRatio <= 1.2) stepsClass = '';
    else if (stepsRatio <= 1.5) stepsClass = 'warning';
    else stepsClass = 'danger';

    const levelLabel = this.isDailyChallenge ? '每日挑战' : String(this.gameState!.level);

    const dailyBestDisplay = this.isDailyChallenge && this.dailyBest.bestSteps !== null
      ? `<div class="stat-card">
           <div class="stat-label">今日最佳</div>
           <div class="stat-value info">${this.dailyBest.bestSteps}</div>
         </div>`
      : `<div class="stat-card">
           <div class="stat-label">关卡</div>
           <div class="stat-value info">${levelLabel}</div>
         </div>`;

    grid.innerHTML = `
      <div class="stat-card">
        <div class="stat-label">当前步数</div>
        <div class="stat-value ${stepsClass}">${this.gameState!.steps}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">最优步数</div>
        <div class="stat-value info">${this.gameState!.optimalSteps}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">营养源</div>
        <div class="stat-value">${this.gameState!.connectedNutrients.length}/${this.gameState!.nutrients.length}</div>
      </div>
      ${dailyBestDisplay}
    `;

    section.appendChild(grid);

    const progressWrap = document.createElement('div');
    progressWrap.style.marginBottom = '24px';
    progressWrap.innerHTML = `
      <div style="display: flex; justify-content: space-between; font-size: 12px; color: #8a8a9a; margin-bottom: 4px;">
      <span>连接进度</span>
      <span>${Math.round(progress)}%</span>
    </div>
    <div class="progress-bar">
      <div class="progress-fill" style="width: ${progress}%"></div>
    </div>
    `;
    section.appendChild(progressWrap);

    return section;
  }

  private createControlsSection(): HTMLElement {
    const section = document.createElement('div');
    section.innerHTML = `<div class="section-title">操作</div>`;

    const controls = document.createElement('div');
    controls.className = 'controls';

    const undoBtn = document.createElement('button');
    undoBtn.className = 'btn btn-secondary';
    undoBtn.innerHTML = '↩️ 撤销上一步';
    undoBtn.disabled = this.gameState!.myceliumCells.length <= 1 || this.isProcessing;
    undoBtn.onclick = () => this.handleUndo();
    controls.appendChild(undoBtn);

    const resetBtn = document.createElement('button');
    resetBtn.className = 'btn btn-secondary';
    resetBtn.innerHTML = '🔄 重置关卡';
    resetBtn.disabled = this.isProcessing;
    resetBtn.onclick = () => this.handleReset();
    controls.appendChild(resetBtn);

    const newGameBtn = document.createElement('button');
    newGameBtn.className = 'btn btn-primary';
    if (this.isDailyChallenge) {
      newGameBtn.innerHTML = '📅 重新挑战今日地图';
      newGameBtn.onclick = () => this.startDailyChallenge();
    } else {
      newGameBtn.innerHTML = '🎮 新游戏';
      newGameBtn.onclick = () => this.startNewGame(this.selectedLevel);
    }
    controls.appendChild(newGameBtn);

    section.appendChild(controls);
    return section;
  }

  private createLegendSection(): HTMLElement {
    const section = document.createElement('div');
    section.innerHTML = `<div class="section-title">图例说明</div>`;

    const legend = document.createElement('div');
    legend.className = 'legend';
    legend.innerHTML = `
      <div class="legend-item">
        <div class="legend-color" style="background: #5fa8d3;"></div>
        <div class="legend-text">🏠 菌丝起点（菌落）</div>
      </div>
      <div class="legend-item">
        <div class="legend-color" style="background: #6ab04c;"></div>
        <div class="legend-text">🍄 菌丝区域</div>
      </div>
      <div class="legend-item">
        <div class="legend-color" style="background: #c68642;"></div>
        <div class="legend-text">🪵 腐木营养源（需连接）</div>
      </div>
      <div class="legend-item">
        <div class="legend-color" style="background: #8b0000;"></div>
        <div class="legend-text">☢️ 重金属污染区（禁止）</div>
      </div>
      <div class="legend-item">
        <div class="legend-color" style="background: #2a2a4a; border: 1px dashed #7ed957;"></div>
        <div class="legend-text">⬜ 可蔓延区域（虚线框）</div>
      </div>
    `;

    section.appendChild(legend);
    return section;
  }

  private showWinModal(): void {
    if (document.querySelector('.win-modal')) return;

    const modal = document.createElement('div');
    modal.className = 'win-modal';

    const steps = this.gameState!.steps;
    const optimal = this.gameState!.optimalSteps;
    const ratio = steps / optimal;

    let stars = 3;
    let starText = '⭐⭐⭐';
    if (ratio > 1.5) {
      stars = 1;
      starText = '⭐☆☆';
    } else if (ratio > 1.2) {
      stars = 2;
      starText = '⭐⭐☆';
    }

    let extraMessage = '';
    if (this.isDailyChallenge) {
      const prevBest = this.dailyBest.bestSteps;
      if (prevBest === null || steps < prevBest) {
        saveDailyBest(steps);
        this.dailyBest = loadDailyBest();
        extraMessage = `<div style="color: #7ed957; font-size: 15px; margin-bottom: 12px; font-weight: 600;">🏆 新纪录！今日最佳: ${steps} 步</div>`;
      } else {
        extraMessage = `<div style="color: #8a8a9a; font-size: 13px; margin-bottom: 12px;">今日最佳: ${prevBest} 步</div>`;
      }
    }

    const titleText = this.isDailyChallenge ? '🎉 每日挑战完成！' : '🎉 连接成功！';

    modal.innerHTML = `
      <div class="win-modal-content">
        <div class="win-title">${titleText}</div>
        <div style="margin: 16px 0;">${starText.split('').map((s, i) => `<span class="star ${s === '⭐' ? 'filled' : ''}" style="animation-delay: ${i * 0.15}s">${s}</span>`).join('')}</div>
        ${extraMessage}
        <div class="win-stats">
          <div class="win-stat">
            <div class="win-stat-label">你的步数</div>
            <div class="win-stat-value">${steps}</div>
          </div>
          <div class="win-stat">
            <div class="win-stat-label">最优步数</div>
            <div class="win-stat-value">${optimal}</div>
          </div>
        </div>
        <div style="color: #8a8a9a; font-size: 13px; margin-bottom: 24px;">
          ${stars === 3 ? '完美！你找到了最优解！' : stars === 2 ? '表现不错，还能更优！' : '再接再厉，寻找更短的路径！'}
        </div>
        <div style="display: flex; gap: 10px; flex-direction: column;">
          ${!this.isDailyChallenge && this.selectedLevel < 5 ? `<button class="btn btn-primary" id="next-level-btn">🚀 下一关</button>` : ''}
          <button class="btn ${this.isDailyChallenge ? 'btn-primary' : 'btn-secondary'}" id="replay-btn">
            ${this.isDailyChallenge ? '🔄 再次挑战今日地图' : '🔄 再玩一次'}
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);

    const nextBtn = modal.querySelector('#next-level-btn');
    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
      document.body.removeChild(modal);
      this.isDailyChallenge = false;
      this.selectedLevel = Math.min(5, this.selectedLevel + 1);
      this.startNewGame(this.selectedLevel);
    });
    }

    const replayBtn = modal.querySelector('#replay-btn')!;
    replayBtn.addEventListener('click', () => {
      document.body.removeChild(modal);
      if (this.isDailyChallenge) {
        this.startDailyChallenge();
      } else {
        this.startNewGame(this.selectedLevel);
      }
    });
  }

  private async startNewGame(level: number): Promise<void> {
    this.setProcessing(true);
    this.isDailyChallenge = false;
    this.showMessage('正在生成新地图...', 'info');

    try {
      this.gameState = await createGame(level);
      this.hexGrid.setGameState(this.gameState);
      this.showMessage(`第 ${level} 关开始！连接所有腐木营养源`, 'success');
      this.renderPanel();
    } catch (e) {
      this.showMessage('创建游戏失败：' + (e instanceof Error ? e.message : '未知错误'), 'error');
    } finally {
      this.setProcessing(false);
    }
  }

  private async startDailyChallenge(): Promise<void> {
    this.setProcessing(true);
    this.isDailyChallenge = true;
    this.dailyBest = loadDailyBest();
    this.showMessage('正在加载今日挑战地图...', 'info');

    try {
      this.dailyChallengeInfo = await getDailyChallengeInfo();
      this.gameState = await createDailyChallengeGame();
      this.hexGrid.setGameState(this.gameState);
      this.showMessage(`📅 每日挑战 (${this.dailyChallengeInfo.date}) 开始！挑战今日最佳记录！`, 'success');
      this.renderPanel();
    } catch (e) {
      this.showMessage('加载每日挑战失败：' + (e instanceof Error ? e.message : '未知错误'), 'error');
    } finally {
      this.setProcessing(false);
    }
  }

  private async handleCellClick(coord: HexCoord): Promise<void> {
    if (this.isProcessing || !this.gameState || this.gameState.status !== 'playing') return;

    const key = coordKey(coord);
    const cell = this.gameState.cells[key];
    if (!cell) return;

    if (cell.type === HexType.POLLUTED) {
      this.showMessage('⚠️ 不能蔓延到重金属污染区！', 'error');
      return;
    }

    this.setProcessing(true);

    try {
      this.gameState = await extendMycelium(this.gameState.id, coord);
      this.hexGrid.setGameState(this.gameState);
      this.hexGrid.showPathPreview(null);
      this.previewPathCoord = null;

      if (this.gameState.status === 'won') {
        this.showMessage('🎊 恭喜！成功连接所有营养源！', 'success');
      } else if (cell.type === HexType.NUTRIENT && cell.nutrientId && this.gameState.connectedNutrients.includes(cell.nutrientId)) {
        this.showMessage('✅ 成功连接一个营养源！', 'success');
      }

      this.renderPanel();
    } catch (e) {
      this.showMessage(e instanceof Error ? e.message : '操作失败', 'error');
    } finally {
      this.setProcessing(false);
    }
  }

  private handleCellHover(coord: HexCoord | null, pixel: PixelCoord | null): void {
    if (!this.gameState) return;

    if (this.tooltipEl) {
      this.tooltipEl.remove();
      this.tooltipEl = null;
    }

    if (!coord || !pixel) {
      this.hexGrid.showPathPreview(null);
      this.previewPathCoord = null;
      return;
    }

    const key = coordKey(coord);
    const cell = this.gameState.cells[key];
    if (!cell) return;

    const myceliumSet = new Set(this.gameState.myceliumCells.map(coordKey));
    if (!myceliumSet.has(key)) {
      if (cell.type !== HexType.POLLUTED) {
        const fromCoord = this.gameState.myceliumCells[this.gameState.myceliumCells.length - 1];
        const path = findPathAStar(fromCoord, coord, this.gameState.cells, this.gameState.gridRadius, [HexType.POLLUTED]);
        if (path) {
          this.hexGrid.showPathPreview(path);
          this.previewPathCoord = coord;

          this.tooltipEl = document.createElement('div');
          this.tooltipEl.className = 'hex-tooltip';
          this.tooltipEl.style.left = `${pixel.x}px`;
          this.tooltipEl.style.top = `${pixel.y}px`;
          const cellName = this.getCellDisplayName(cell);
          const reachable = this.hexGrid['reachableKeys']?.has(key) ? '（可直接蔓延）' : '';
          this.tooltipEl.textContent = `${cellName} ${reachable} • 路径长度: ${path.length - 1} 步`;
          document.body.appendChild(this.tooltipEl);
        }
      }
    }
  }

  private getCellDisplayName(cell: any): string {
    switch (cell.type) {
      case HexType.EMPTY: return '空白区域';
      case HexType.NUTRIENT: return '🪵 腐木营养源';
      case HexType.POLLUTED: return '☢️ 污染区';
      case HexType.MYCELIUM: return '🍄 菌丝区';
      case HexType.START: return '🏠 起点菌落';
      default: return '未知';
    }
  }

  private async handleUndo(): Promise<void> {
    if (!this.gameState) return;
    this.setProcessing(true);

    try {
      this.gameState = await undoMove(this.gameState.id);
      this.hexGrid.setGameState(this.gameState);
      this.hexGrid.showPathPreview(null);
      this.showMessage('↩️ 已撤销上一步', 'info');
      this.renderPanel();
    } catch (e) {
      this.showMessage(e instanceof Error ? e.message : '撤销失败', 'error');
    } finally {
      this.setProcessing(false);
    }
  }

  private async handleReset(): Promise<void> {
    if (!this.gameState) return;
    this.setProcessing(true);
    this.showMessage('正在重置...', 'info');

    try {
      if (this.isDailyChallenge) {
        this.gameState = await createDailyChallengeGame();
      } else {
        this.gameState = await resetGame(this.gameState.id);
      }
      this.hexGrid.setGameState(this.gameState);
      this.hexGrid.showPathPreview(null);
      this.showMessage('🔄 关卡已重置', 'info');
      this.renderPanel();
    } catch (e) {
      this.showMessage(e instanceof Error ? e.message : '重置失败', 'error');
    } finally {
      this.setProcessing(false);
    }
  }

  private showMessage(text: string, type: MessageType = 'info'): void {
    this.message = { text, type };
    if (this.messageTimeout) {
      clearTimeout(this.messageTimeout);
    }
    this.renderPanel();

    if (!(type === 'success' && this.gameState?.status === 'won')) {
      this.messageTimeout = setTimeout(() => {
        this.message = null;
        this.renderPanel();
      }, 3000);
    }
  }

  private setProcessing(processing: boolean): void {
    this.isProcessing = processing;
    if (processing || this.gameState) {
      this.renderPanel();
    }
  }
}
