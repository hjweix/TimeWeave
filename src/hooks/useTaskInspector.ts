import { useEffect, useRef, useState } from "react";
import type { Task } from "../types";
import { useTask } from "./useData";

export function useTaskInspector({ enabled, beforeTaskChange }: { enabled:boolean; beforeTaskChange:()=>Promise<void> }) {
 const [selectedTaskId,setSelectedTaskId]=useState<string|null>(null);
 const [detailTask,setDetailTask]=useState<Task|null>(null);
 const [detailBlockId,setDetailBlockId]=useState<string>();
 const triggerRef=useRef<HTMLElement|null>(null);
 const selectionVersion=useRef(0);
 const taskQuery=useTask(enabled?selectedTaskId:null);
 useEffect(()=>{
  if(taskQuery.data && taskQuery.data.id===selectedTaskId)setDetailTask(taskQuery.data);
  else if(selectedTaskId&&taskQuery.isSuccess&&!taskQuery.data){setSelectedTaskId(null);setDetailTask(null);}
 },[taskQuery.data,taskQuery.isSuccess,selectedTaskId]);
 async function openTaskDetail(id:string,trigger?:HTMLElement,blockId?:string,onToggleClose?:()=>void){
  const shouldClose=onToggleClose && id===selectedTaskId && blockId===detailBlockId;
  const version=++selectionVersion.current;
  if(shouldClose || id!==selectedTaskId){try{await beforeTaskChange();}catch{return false;}}
  if(version!==selectionVersion.current)return false;
  if(shouldClose){
   closeTaskDetail();
   onToggleClose();
   return true;
  }
  if(id!==selectedTaskId)setDetailTask(null);
  triggerRef.current=trigger??(document.activeElement instanceof HTMLElement?document.activeElement:null);
  setDetailBlockId(blockId);setSelectedTaskId(id);
  return true;
 }
 function closeTaskDetail(){
  selectionVersion.current++;setSelectedTaskId(null);setDetailTask(null);
  const trigger=triggerRef.current;requestAnimationFrame(()=>{if(trigger?.isConnected)trigger.focus({preventScroll:true});});
 }
 function clearTaskDetail(id?:string){if(!id||id===selectedTaskId){selectionVersion.current++;setSelectedTaskId(null);setDetailTask(null);}}
 return {selectedTaskId,detailTask,detailBlockId,openTaskDetail,closeTaskDetail,clearTaskDetail,taskQuery};
}
