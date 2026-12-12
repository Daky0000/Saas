import { useEffect, useLayoutEffect, useId, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Compass,
  X,
} from 'lucide-react';

export type TourStep = {
  id?: string;
  title: string;
  description: string;
  emoji?: string;
  target?: string;
  placement?: 'top' | 'bottom' | 'left' | 'right' | 'center';
  page?: string;
  badge?: string;
  actionLabel?: string;
};

export type GuidedTourProps = {
  isOpen: boolean;
  steps: TourStep[];
  initialStepIndex?: number;
  tourTitle?: string;
  onClose: () => void;
  onComplete?: () => void;
  currentPage?: string;
  onNavigate?: (page: string) => void;
};

export const SYSTEM_TOUR_STEPS: TourStep[] = [
  {id:'intro',title:'Your first post, one step at a time',description:'Add your business details, connect a channel, plan your content, then review your drafts. You can leave this tour at any time.',placement:'center',page:'quick-start',badge:'Quick start',actionLabel:'Show me'},
  {id:'memory',title:'1. Teach your AI',description:'Save your business facts, audience, and voice. Preferences can be edited or deleted. Keep image references and characters under Images.',target:'[data-tour="memory-tabs"]',page:'memory',placement:'bottom',badge:'Brand & memory'},
  {id:'channels',title:'2. Connect a channel',description:'Connect the accounts you want to publish to. If an account needs attention, reconnect it before scheduling content.',target:'[data-tour-id="integrations-cards"]',page:'integrations',placement:'top',badge:'Channels'},
  {id:'campaign',title:'3. Plan your content',description:'Complete the brief, choose your posting plan, and request an estimate. Approve the cost only when you are ready to create drafts.',target:'[data-tour="campaign-steps"]',page:'campaign-studio',placement:'bottom',badge:'Campaigns'},
  {id:'posts',title:'4. Review before publishing',description:'Check the copy, images, and videos in Posts. Choose the channel and date when each post is ready. You can also write an individual post here.',target:'[data-tour-id="btn-new-post"]',page:'posts',placement:'bottom',badge:'Posts & calendar'},
  {id:'help',title:'Come back whenever you need help',description:'Start here stays in your menu. Find a one-minute tour for each tool, or use Show me how inside Campaigns.',placement:'center',page:'quick-start',badge:'Ready when you are',actionLabel:'Explore my workspace'},
];

export default function GuidedTour({
  isOpen,
  steps,
  initialStepIndex = 0,
  tourTitle = 'Guided Tour',
  onClose,
  onComplete,
  currentPage,
  onNavigate,
}: GuidedTourProps) {
  const [stepIndex, setStepIndex] = useState(initialStepIndex);
  const [targetRect, setTargetRect] = useState<DOMRect | null>(null);
  const [cardPlacement, setCardPlacement] = useState<'top' | 'bottom' | 'left' | 'right' | 'center'>('center');
  const [popoverStyle, setPopoverStyle] = useState<React.CSSProperties>({});

  const cardRef = useRef<HTMLDivElement>(null);
  const titleId=useId(),descriptionId=useId();
  const [viewWidth,setViewWidth]=useState(window.innerWidth);
  useEffect(()=>{
    if(!isOpen)return;
    const previous=document.activeElement as HTMLElement|null;
    const timer=window.setTimeout(()=>cardRef.current?.querySelector<HTMLButtonElement>('[data-tour-primary]')?.focus(),80);
    return ()=>{window.clearTimeout(timer);if(previous?.isConnected)previous.focus();else document.getElementById('workspace')?.focus();};
  },[isOpen]);

  // Sync stepIndex when initialStepIndex changes
  useEffect(() => {
    if (isOpen) {
      setStepIndex(initialStepIndex);
    }
  }, [isOpen, initialStepIndex]);

  const currentStep = steps[stepIndex] ?? steps[0];
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === steps.length - 1;

  // Navigate first, then locate the visible control on the destination page.
  useEffect(()=>{
    if(isOpen && currentStep?.page && currentPage!==currentStep.page)onNavigate?.(currentStep.page);
  },[isOpen,currentStep?.page,currentPage,onNavigate]);
  useEffect(()=>{
    if(!isOpen || !currentStep)return;
    setTargetRect(null);
    if(!currentStep.target || (currentStep.page && currentPage!==currentStep.page))return;
    let cancelled=false,timer=0,attempts=0;
    const locate=()=>{
      if(cancelled)return;
      const element=Array.from(document.querySelectorAll<HTMLElement>(currentStep.target!)).find(el=>el.getBoundingClientRect().width>0 && el.getBoundingClientRect().height>0);
      if(element){
        const rect=element.getBoundingClientRect();
        if(rect.top<60 || rect.bottom>window.innerHeight-40)element.scrollIntoView({behavior:'auto',block:'center'});
        setTargetRect(element.getBoundingClientRect());
        return;
      }
      if(++attempts<25)timer=window.setTimeout(locate,100);
    };
    locate();
    return ()=>{cancelled=true;window.clearTimeout(timer);};
  },[isOpen,currentStep,currentPage]);

  // Listen to window resize and scroll
  useEffect(() => {
    if (!isOpen) return;
    const handleReposition = () => {
      setViewWidth(window.innerWidth);
      if (currentStep?.target) {
        const el = document.querySelector(currentStep.target) as HTMLElement | null;
        if (el) {
          setTargetRect(el.getBoundingClientRect());
        }
      }
    };
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    return () => {
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [isOpen, currentStep]);

  // Compute Popover Position based on Target Rect & Desired Placement
  useLayoutEffect(() => {
    if (!isOpen) return;

    const CARD_WIDTH = Math.min(380, window.innerWidth - 32);
    const CARD_HEIGHT = cardRef.current?.offsetHeight ?? 240;
    const SPACING = 14;

    if (!targetRect || currentStep?.placement === 'center') {
      setCardPlacement('center');
      setPopoverStyle({
        position: 'fixed',
        top: '50%',
        left: '50%',
        transform: 'translate(-50%, -50%)',
        width: CARD_WIDTH,
      });
      return;
    }

    let desired = currentStep?.placement ?? 'bottom';
    let top = 0;
    let left = 0;

    // Check bottom placement
    if (desired === 'bottom') {
      top = targetRect.bottom + SPACING;
      left = targetRect.left + targetRect.width / 2 - CARD_WIDTH / 2;
      // Flip to top if not enough room on bottom
      if (top + CARD_HEIGHT > window.innerHeight - 16 && targetRect.top - CARD_HEIGHT - SPACING > 16) {
        desired = 'top';
        top = targetRect.top - CARD_HEIGHT - SPACING;
      }
    } else if (desired === 'top') {
      top = targetRect.top - CARD_HEIGHT - SPACING;
      left = targetRect.left + targetRect.width / 2 - CARD_WIDTH / 2;
      // Flip to bottom if not enough room on top
      if (top < 16 && targetRect.bottom + CARD_HEIGHT + SPACING < window.innerHeight - 16) {
        desired = 'bottom';
        top = targetRect.bottom + SPACING;
      }
    } else if (desired === 'right') {
      top = targetRect.top + targetRect.height / 2 - CARD_HEIGHT / 2;
      left = targetRect.right + SPACING;
      // Flip to left if not enough room on right
      if (left + CARD_WIDTH > window.innerWidth - 16 && targetRect.left - CARD_WIDTH - SPACING > 16) {
        desired = 'left';
        left = targetRect.left - CARD_WIDTH - SPACING;
      }
    } else if (desired === 'left') {
      top = targetRect.top + targetRect.height / 2 - CARD_HEIGHT / 2;
      left = targetRect.left - CARD_WIDTH - SPACING;
      // Flip to right if not enough room on left
      if (left < 16 && targetRect.right + CARD_WIDTH + SPACING < window.innerWidth - 16) {
        desired = 'right';
        left = targetRect.right + SPACING;
      }
    }

    // Clamp inside viewport
    left = Math.max(16, Math.min(left, window.innerWidth - CARD_WIDTH - 16));
    top = Math.max(16, Math.min(top, window.innerHeight - CARD_HEIGHT - 16));

    setCardPlacement(desired);
    setPopoverStyle({
      position: 'fixed',
      top,
      left,
      width: CARD_WIDTH,
    });
  }, [isOpen, targetRect, currentStep, stepIndex,viewWidth]);

  // Keyboard navigation: Enter/Right = Next, Left = Prev, Esc = Exit
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if(e.key==='Tab') {
        const controls=Array.from(cardRef.current?.querySelectorAll<HTMLButtonElement>('button:not([disabled])') || []);
        const first=controls[0],last=controls[controls.length-1];
        if(e.shiftKey && (document.activeElement===first || !cardRef.current?.contains(document.activeElement))){e.preventDefault();last?.focus();}
        else if(!e.shiftKey && (document.activeElement===last || !cardRef.current?.contains(document.activeElement))){e.preventDefault();first?.focus();}
        return;
      }
      if((e.target as HTMLElement)?.closest('input,textarea,select,[contenteditable="true"]') && e.key!=='Escape')return;
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (isLast) {
          handleFinish();
        } else {
          setStepIndex((i) => Math.min(steps.length - 1, i + 1));
        }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (!isFirst) {
          setStepIndex((i) => Math.max(0, i - 1));
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isFirst, isLast, steps.length, onClose]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleNext = () => {
    if (isLast) {
      handleFinish();
    } else {
      setStepIndex((i) => i + 1);
    }
  };

  const handlePrev = () => {
    if (!isFirst) {
      setStepIndex((i) => i - 1);
    }
  };

  const handleFinish = () => {
    localStorage.setItem('system_tour_completed', '1');
    onComplete?.();
    onClose();
  };

  if (!isOpen || !currentStep) return null;

  const pad = 8;
  const progressPercent = ((stepIndex + 1) / steps.length) * 100;

  return (
    <div className="guided-tour-root">
      {/* ── Dark Backdrop with Cutout Spotlight ── */}
      <svg
        className="fixed inset-0 w-full h-full pointer-events-auto z-[9990] transition-opacity duration-300"
        style={{ pointerEvents: 'auto' }}
        onClick={(e) => {
          // Prevent accidental backdrop clicks from interfering
          e.stopPropagation();
        }}
      >
        <defs>
          <mask id="guided-tour-spotlight-mask">
            <rect width="100%" height="100%" fill="white" />
            {targetRect && cardPlacement !== 'center' && (
              <rect
                x={targetRect.left - pad}
                y={targetRect.top - pad}
                width={targetRect.width + pad * 2}
                height={targetRect.height + pad * 2}
                rx="12"
                ry="12"
                fill="black"
              />
            )}
          </mask>
        </defs>
        <rect
          width="100%"
          height="100%"
          fill="rgba(15, 23, 42, 0.68)"
          mask="url(#guided-tour-spotlight-mask)"
          className="transition-all duration-300"
        />
      </svg>

      {/* ── Highlight Border Ring around Target ── */}
      {targetRect && cardPlacement !== 'center' && (
        <div
          className="fixed pointer-events-none z-[9992] transition-all duration-300 ease-out"
          style={{
            left: targetRect.left - pad,
            top: targetRect.top - pad,
            width: targetRect.width + pad * 2,
            height: targetRect.height + pad * 2,
            borderRadius: 12,
            boxShadow:
              '0 0 0 2px #3B82F6, 0 0 0 6px rgba(59, 130, 246, 0.28), 0 0 24px rgba(59, 130, 246, 0.45)',
          }}
        >
          {/* Animated beacon badge */}
          <span className="absolute -top-1.5 -right-1.5 flex h-4 w-4">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-4 w-4 bg-blue-600 border-2 border-white" />
          </span>
        </div>
      )}

      {/* ── Floating Popover Card ── */}
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        style={{...popoverStyle,maxHeight:'calc(100dvh - 32px)',overflowY:'auto'}}
        className="fixed z-[9995] rounded-2xl border border-slate-200/80 bg-white shadow-2xl shadow-slate-900/30 overflow-hidden transition-all duration-200 ease-out animate-in fade-in zoom-in-95"
      >
        {/* Top Progress Bar */}
        <div className="h-1.5 w-full bg-slate-100">
          <div
            className="h-full bg-blue transition-all duration-300 ease-out"
            style={{ width: `${progressPercent}%` }}
          />
        </div>

        {/* Card Header */}
        <div className="flex items-center justify-between px-5 pt-4 pb-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-700">
              <Compass size={12} className="text-blue-600" />
              {currentStep.badge || tourTitle}
            </span>
            <span className="text-[11.5px] font-mono font-medium text-slate-400">
              {stepIndex + 1} / {steps.length}
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors"
            title="Exit tour (Esc)"
            aria-label="Close tour"
          >
            <X size={15} />
          </button>
        </div>

        {/* Card Content */}
        <div className="px-5 py-3">
          <div className="flex items-start gap-3.5 mb-2.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-blue-50 to-indigo-100 text-2xl shadow-inner border border-blue-100/60">
              {currentStep.emoji || <Compass size={20} />}
            </div>
            <div className="flex-1 min-w-0 pt-0.5">
              <h3 id={titleId} className="text-[15px] font-bold text-slate-900 leading-snug tracking-tight">
                {currentStep.title}
              </h3>
            </div>
          </div>

          <p id={descriptionId} className="text-[13px] text-slate-600 leading-relaxed font-normal">
            {currentStep.description}
          </p>
        </div>

        {/* Card Footer with Controls */}
        <div className="flex items-center justify-between border-t border-slate-100 px-5 py-3.5 bg-slate-50/70">
          <button
            type="button"
            onClick={onClose}
            className="min-h-10 text-xs font-medium text-slate-400 hover:text-slate-600 transition-colors"
          >
            Skip tour
          </button>

          <div className="flex items-center gap-2">
            {!isFirst && (
              <button
                type="button"
                onClick={handlePrev}
                className="inline-flex min-h-10 items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors shadow-sm"
              >
                <ArrowLeft size={13} />
                Back
              </button>
            )}

            <button
              type="button"
              data-tour-primary
              onClick={handleNext}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-blue-700 transition-colors shadow-md shadow-blue-500/20"
            >
              <span>{currentStep.actionLabel || (isLast ? 'Finish' : 'Next')}</span>
              {isLast ? <Check size={13} /> : <ArrowRight size={13} />}
            </button>
          </div>
        </div>

        {/* Keyboard Hint */}
        <div className="px-5 py-1.5 bg-slate-100/60 border-t border-slate-200/50 hidden sm:flex items-center justify-between text-[10.5px] text-slate-400 font-mono">
          <span>Navigate: ← → · Tab</span>
          <span>Close: Esc</span>
        </div>
      </div>
    </div>
  );
}
