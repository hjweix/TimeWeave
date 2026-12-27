import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { Task, TimeBlock, TimeBlockKind, AgentScheduleProposal, AgentScheduleChange } from "../types";
import { useAllTimeBlocks, useApplyAgentSchedule, useCancelAgentSchedule, usePrepareAgentSchedule, useUserScheduleAction } from "../hooks/useData";
import { dateTimeFromMinutes, todayStr } from "../lib/time";
import { DateInput, DateTimeInput, DurationSelect, TimeInput, Select, Button } from "./ui/FormControls";
import { moveSlotIsFree, recommendMoveSlots, shiftMoveEnd } from "../lib/moveSlots";
import { DurationShortcuts } from "./ScheduleRange";
import { useSchedulePreview } from "./SchedulePreview";
import { ScheduleActions } from "./ScheduleDialogLayout";
import { Dialog, DialogDescription, DialogTitle } from "./ui/Dialog";

const MS_PER_MINUTE = 60_000;

export function ScheduleTaskDialog({ task, open, onOpenChange, initial, agentPreview=false, createTask=false, editBlock=null, onConfirmed, onUndoableOperation }: {
  task: Task|null; open:boolean; onOpenChange:(open:boolean)=>void;
  initial?: {date?:string;duration?:number;windowStart?:string;windowEnd?:string;kind?:TimeBlockKind};
  agentPreview?:boolean; createTask?:boolean; editBlock?:TimeBlock|null;
  onConfirmed?:()=>void; onUndoableOperation?:(id:string)=>void;
}) {
  const [start,setStart]=useState(""); const [end,setEnd]=useState("");
  const [kind,setKind]=useState<TimeBlockKind>("focus");
  const [error,setError]=useState<string|null>(null);
  const [proposal,setProposal]=useState<AgentScheduleProposal|null>(null);
  const [recommended, setRecommended] = useState(false);
  const [moving, setMoving] = useState(false);
  const movingRef = useRef(false);
  const moveBlock = agentPreview ? editBlock : null;
  const allBlocks = useAllTimeBlocks(open && !!moveBlock);
  const date = start.slice(0, 10);
  // Picker fields store local calendar values without a time zone.
  useSchedulePreview(open && !!task && !agentPreview, task?.title ?? "", start, end);
  const startStamp = Date.parse(start + "Z");
  const duration = (Date.parse(end + "Z") - startStamp) / MS_PER_MINUTE;
  const slots = moveBlock && date && allBlocks.data ? recommendMoveSlots(allBlocks.data, moveBlock, date) : [];
  const schedule=useUserScheduleAction(); const prepare=usePrepareAgentSchedule();
  const apply=useApplyAgentSchedule(); const cancel=useCancelAgentSchedule();
  useEffect(()=>{
    if(!open||!task)return;
    const day=initial?.date??todayStr(); const time=initial?.windowStart??"09:00";
    const minutes=Number(time.slice(0,2))*60+Number(time.slice(3,5));
    setStart(editBlock?.startAt.slice(0,16)??dateTimeFromMinutes(day,minutes).slice(0,16));
    setEnd(editBlock?.endAt.slice(0,16)??dateTimeFromMinutes(day,minutes+(initial?.duration??60)).slice(0,16));
    setKind(initial?.kind??editBlock?.kind??"focus");setProposal(null);setError(null);setRecommended(false);
  },[open,task?.id,editBlock?.id]);
  function discard(){if(proposal)void cancel.mutateAsync(proposal.id).catch(()=>undefined);setProposal(null);}
  function close(next:boolean){if(movingRef.current)return;if(!next)discard();onOpenChange(next);}
  function changeDuration(minutes: number | null) {
    if (minutes === null) return;
    const nextEnd = new Date(startStamp + minutes * MS_PER_MINUTE);
    if (!Number.isFinite(nextEnd.getTime()) || nextEnd.getUTCFullYear() > 9999) {
      setError("持续时间超出可设置的日期范围。");
      return;
    }
    discard();
    setEnd(nextEnd.toISOString().slice(0, 16));
    setError(null);
  }
  function changeMoveTimes(nextStart: string, nextEnd: string, fromRecommendation = false) {
    setStart(nextStart);
    setEnd(nextEnd);
    setRecommended(fromRecommendation);
    setError(null);
  }

  async function confirmMove(block: TimeBlock) {
    if (movingRef.current) return;
    movingRef.current = true;
    setMoving(true);
    let proposalId: string | undefined;
    const validate = async () => {
      const blocks = await api.listTimeBlocks();
      const current = blocks.find(({ id }) => id === block.id);
      if (!current || current.startAt !== block.startAt || current.endAt !== block.endAt) {
        throw new Error("原安排已变更，请关闭弹窗后重新打开。");
      }
      if (recommended && !moveSlotIsFree(blocks, block.id, start, end)) {
        void allBlocks.refetch();
        throw new Error("这个空档已被占用，请重新选择。");
      }
    };
    try {
      await validate();
      const prepared = await prepare.mutateAsync([{ type: "move", blockId: block.id, newStart: start + ":00", newEnd: end + ":00" }]);
      proposalId = prepared.id;
      await validate();
      await apply.mutateAsync(prepared.id);
      proposalId = undefined;
      onOpenChange(false);
      onConfirmed?.();
    } finally {
      movingRef.current = false;
      setMoving(false);
      if (proposalId) void cancel.mutateAsync(proposalId).catch(() => undefined);
    }
  }
  async function confirm(){
    if(!task)return;
    setError(null);
    if(!start||!end||new Date(end)<=new Date(start)){setError("结束时间必须晚于开始时间。");return;}
    try {
      if (moveBlock) {
        await confirmMove(moveBlock);
        return;
      }
      if(agentPreview){
        if(!proposal){
          const changes:AgentScheduleChange[]=editBlock?[{type:"move",blockId:editBlock.id,newStart:start+":00",newEnd:end+":00"}]:[{type:"create",taskId:task.id,taskTitle:createTask?task.title:undefined,blockId:crypto.randomUUID(),startAt:start+":00",endAt:end+":00",kind}];
          setProposal(await prepare.mutateAsync(changes));return;
        }
        const result=await apply.mutateAsync(proposal.id);onUndoableOperation?.(result.id);
      }else{
        const result=await schedule.mutateAsync(editBlock?{type:"move",blockId:editBlock.id,newStart:start+":00",newEnd:end+":00"}:{type:"create",taskId:task.id,startAt:start+":00",endAt:end+":00",kind});onUndoableOperation?.(result.id);
      }
      setProposal(null);onOpenChange(false);onConfirmed?.();
    }catch(error){setError(error instanceof Error?error.message:"设置时间失败，请重试。");}
  }
  const pending=moving||schedule.isPending||prepare.isPending||apply.isPending;
  return <Dialog open={open&&!!task} onOpenChange={close} className="h-auto max-h-[calc(100dvh-72px)] max-w-md">
    <div className="min-h-0 overflow-y-auto p-5">
    <DialogTitle className="text-sm font-medium text-ink-muted">{editBlock?"调整任务时间":"设置任务时间"}</DialogTitle>
    <DialogDescription className="mt-2 break-words text-xl font-semibold text-ink">{task?.title}</DialogDescription>
    <div className="mt-4 space-y-3">
      {moveBlock ? (
        <fieldset disabled={pending} className="space-y-3">
          <div className="rounded-lg bg-surface-2 px-3 py-2 text-xs tabular-nums text-ink-muted">
            <div>原安排 {moveBlock.startAt.slice(0, 16).replace("T", " ")} → {moveBlock.endAt.slice(0, 16).replace("T", " ")}</div>
            <div className="mt-1 text-ink">新安排 {start.replace("T", " ")} → {end.replace("T", " ")}</div>
          </div>
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-ink-muted">推荐空档</p>
            {slots.length > 0 ? <div className="flex flex-wrap gap-2">
              {slots.map((slot) => <Button key={slot.start} size="sm" variant="outline"
                aria-pressed={recommended && start === slot.start && end === slot.end}
                className="aria-pressed:border-accent aria-pressed:text-accent"
                onClick={() => changeMoveTimes(slot.start, slot.end, true)}>
                {slot.start.slice(11)}–{slot.end.slice(0, 10) === date ? "" : "次日 "}{slot.end.slice(11)}
              </Button>)}
            </div> : <p className="text-xs text-ink-muted">{allBlocks.isPending ? "正在读取日程…" : allBlocks.isError ? "无法读取空档，仍可手动调整。" : "当天没有可推荐的空档。"}</p>}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <span className="col-span-2 text-xs text-ink-muted">开始</span>
            <DateInput aria-label="开始日期" value={date} onValueChange={(next) => changeMoveTimes(next + start.slice(10), shiftMoveEnd(start, end, next))} />
            <TimeInput aria-label="开始时间" value={start.slice(11)} onValueChange={(next) => changeMoveTimes(date + "T" + next, end)} />
            <span className="col-span-2 text-xs text-ink-muted">结束</span>
            <DateInput aria-label="结束日期" value={end.slice(0, 10)} onValueChange={(next) => changeMoveTimes(start, next + end.slice(10))} />
            <TimeInput aria-label="结束时间" value={end.slice(11)} onValueChange={(next) => changeMoveTimes(start, end.slice(0, 11) + next)} />
          </div>
        </fieldset>
      ) : <fieldset disabled={pending} className="tw-range space-y-3">
        {!editBlock && (
          <div className="flex items-center justify-between gap-3">
            <span className="block text-xs text-ink-muted">持续时间</span>
            <DurationSelect
              compact hasShortcuts ariaLabel="持续时间"
              value={duration > 0 ? duration : null}
              fallbackLabel="选择持续时间"
              onChange={changeDuration}
              disabled={pending || !Number.isFinite(startStamp)}
            />
          </div>
        )}
        <label className="block space-y-1 text-xs text-ink-muted"><span>开始</span><DateTimeInput aria-label="开始时间" value={start} allowEmpty={false} onValueChange={(value)=>{discard();setStart(value);}} /></label>
        <label className="block space-y-1 text-xs text-ink-muted"><span>结束</span><DateTimeInput aria-label="结束时间" value={end} allowEmpty={false} onValueChange={(value)=>{discard();setEnd(value);}} /></label>
        {!editBlock && <DurationShortcuts duration={duration} onChange={changeDuration} />}
      </fieldset>}
      {!editBlock&&<Select ariaLabel="任务类型" value={kind} onValueChange={(value)=>{discard();setKind(value as TimeBlockKind);}} options={[{value:"focus",label:"专注"},{value:"meeting",label:"会议"},{value:"interruption",label:"中断"},{value:"break",label:"休息"},{value:"routine",label:"日常"}]} />}
      {proposal&&<p role="status" className="rounded-lg bg-accent/10 p-3 text-sm text-accent">方案已准备，请确认后应用。</p>}
    </div>
    </div>
    <ScheduleActions message={error ?? undefined}><Button variant="ghost" onClick={()=>close(false)} disabled={pending}>取消</Button><Button className="tw-commit" onClick={()=>void confirm()} disabled={pending || (!!moveBlock && start === moveBlock.startAt.slice(0, 16) && end === moveBlock.endAt.slice(0, 16))}>{pending?"处理中…":moveBlock?"确认移动":agentPreview&&!proposal?"预览方案":"确认"}</Button></ScheduleActions>
  </Dialog>;
}
