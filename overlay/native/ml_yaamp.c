#define UNICODE
#define _UNICODE
#include <windows.h>
#include <commctrl.h>
#include <stdio.h>
#include <stdlib.h>
#include <wchar.h>

// Winamp 5.666 media library plug-in ABI, as documented in ml.h and wa_ipc.h.
typedef struct { int version; const wchar_t *description; int (*init)(void); void (*quit)(void);
 INT_PTR (*message)(int,INT_PTR,INT_PTR,INT_PTR); HWND winamp,library; HINSTANCE dll; void *services; } Plugin;
typedef struct { size_t size; UINT_PTR id,parent; wchar_t *title; size_t length; BOOL children; int image; } TreeItem;
typedef struct {const wchar_t *url,*title,*ext; int length;} AudioFile;
static Plugin plugin;
static HWND dispatcher,view,table,query,notice;
static HBITMAP sectionIcon;
static HFONT headingFont;
static BOOL signedIn;
static BOOL nativeOnly;
enum { IDC_QUERY=1, IDC_TABLE=2, IDC_NOTICE=3, IDC_SECTION_ICON=4, IDC_HEADING=5 };
static HANDLE pipeHandle=INVALID_HANDLE_VALUE,thread;
static INT_PTR skin;
static int nodes[8],section,generation;
static wchar_t *sections[]={L"Яндекс Музыка",L"Моя волна",L"Мне нравится",L"Мои плейлисты",L"Альбомы",L"Исполнители",L"Поиск",L"История"};
enum { CMD_LOGIN=11,CMD_SEARCH,CMD_PLAY,CMD_QUEUE,CMD_CLASSIC,CMD_LIKE,CMD_UNLIKE,CMD_BACK,CMD_WAVE,CMD_LIKE_CURRENT };
static LRESULT ml(WPARAM p,LPARAM id){return SendMessageW(plugin.library,WM_USER+0x1000,p,id);}
static LRESULT wa(WPARAM p,LPARAM id){return SendMessageW(plugin.winamp,WM_USER,p,id);}
typedef struct TrackTitle {
 struct TrackTitle *next;
 wchar_t *url,*title;
 int length;
} TrackTitle;
static TrackTitle *titles;

static void clearTitles(void){
 while(titles){TrackTitle *entry=titles;titles=entry->next;free(entry->url);free(entry->title);free(entry);}
}

static void rememberTitle(const AudioFile *audio){
 TrackTitle *entry=calloc(1,sizeof(*entry));
 if(!entry)return;
 entry->url=_wcsdup(audio->url);entry->title=_wcsdup(audio->title);
 if(!entry->url||!entry->title){free(entry->url);free(entry->title);free(entry);return;}
 entry->length=audio->length;entry->next=titles;titles=entry;
}
static BOOL transfer(BOOL writing,char *bytes,DWORD count,DWORD *done){
 OVERLAPPED op={0};op.hEvent=CreateEventW(NULL,TRUE,FALSE,NULL);
 BOOL ok=writing?WriteFile(pipeHandle,bytes,count,done,&op):ReadFile(pipeHandle,bytes,count,done,&op);
 if(!ok&&GetLastError()==ERROR_IO_PENDING)ok=GetOverlappedResult(pipeHandle,&op,done,TRUE);
 CloseHandle(op.hEvent);return ok;
}
static void sendLine(const wchar_t *verb,int n,const wchar_t *arg){
 wchar_t buf[2300]; char bytes[9500]; DWORD done;
 _snwprintf(buf,2299,L"%ls\t%d\t%ls",verb,n,arg?arg:L"");buf[2299]=0;
 for(wchar_t *p=buf;*p;p++)if(*p==L'\r'||*p==L'\n')*p=L' ';
 int len=WideCharToMultiByte(CP_UTF8,0,buf,-1,bytes,sizeof(bytes)-1,0,0);
 if(len>0&&pipeHandle!=INVALID_HANDLE_VALUE){bytes[len-1]='\n';transfer(TRUE,bytes,len,&done);}
}
static LRESULT CALLBACK playerProc(HWND hwnd,UINT msg,WPARAM wp,LPARAM lp,UINT_PTR id,DWORD_PTR ref){
 if(msg==WM_USER&&lp==851&&wp){
  struct {const wchar_t *filename;wchar_t *title;int length,format;} *request=(void*)wp;
  for(TrackTitle *entry=titles;entry;entry=entry->next){
   if(request->filename&&request->title&&!wcscmp(entry->url,request->filename)){
    wcsncpy(request->title,entry->title,1023);request->title[1023]=0;
    request->length=entry->length>0?entry->length:-1;
    return TRUE;
   }
  }
 }
 if(msg==WM_USER&&lp==3043&&wp){
  struct {int elapsed,fullStop;} *status=(void*)wp;
  sendLine(status->fullStop?L"EOF":L"STOP",(int)wa(0,124),L"");
 }
 return DefSubclassProc(hwnd,msg,wp,lp);
}
static DWORD WINAPI receive(void *unused){
 char buf[4096],line[65536];DWORD n;size_t used=0;
 while(transfer(FALSE,buf,sizeof(buf),&n)&&n){
  for(DWORD i=0;i<n;i++)if(buf[i]=='\n'){
   line[used]=0;int size=MultiByteToWideChar(CP_UTF8,0,line,-1,NULL,0);
   wchar_t *wide=calloc(size,sizeof(wchar_t));
   if(wide){MultiByteToWideChar(CP_UTF8,0,line,-1,wide,size);if(!PostMessageW(dispatcher,WM_APP+1,0,(LPARAM)wide))free(wide);}
   used=0;
  }else if(used+1<sizeof(line))line[used++]=buf[i];
 }
 return 0;
}
static void fetch(void){wchar_t term[512];GetWindowTextW(query,term,512);generation++;
 ListView_DeleteAllItems(table);SetWindowTextW(notice,L"Загрузка…");
 wchar_t args[600];swprintf(args,600,L"%d\t%ls",section,term);sendLine(L"VIEW",generation,args);}
static void selectItems(BOOL play){
 int row=-1;BOOL first=TRUE;
 while((row=ListView_GetNextItem(table,row,LVNI_SELECTED))>=0){
  LVITEMW item={0};item.mask=LVIF_PARAM;item.iItem=row;ListView_GetItem(table,&item);
  wchar_t args[64];swprintf(args,64,L"%d\t%lld",play&&first,(long long)item.lParam);
  sendLine(L"CHOOSE",generation,args);first=FALSE;
  if(play)return;
 }
}
static void command(int cmd){
 if(cmd==CMD_LIKE_CURRENT){
  if(!signedIn){SetWindowTextW(notice,L"Для отметки нужен вход в Яндекс Музыку.");return;}
  INT_PTR state=wa(0,104);
  const wchar_t *url=state==1||state==3?(const wchar_t*)wa(0,3031):NULL;
  if(!url||!url[0]){SetWindowTextW(notice,L"Сначала включите трек из Яндекс Музыки.");return;}
  sendLine(L"LIKE_CURRENT",generation,url);
  return;
 }
 if(cmd==CMD_WAVE){
  if(!signedIn){sendLine(L"LOGIN",0,L"");return;}
  SetWindowTextW(notice,L"Запускаем Мою волну…");
  sendLine(L"WAVE",generation,L"");
  return;
 }
 if(cmd==CMD_LOGIN)sendLine(L"LOGIN",0,L"");
 if(cmd==CMD_CLASSIC)sendLine(L"CLASSIC",0,L"");
 if(cmd==CMD_SEARCH||cmd==CMD_BACK)fetch();
 if(cmd==CMD_PLAY||cmd==CMD_QUEUE)selectItems(cmd==CMD_PLAY);
 if(cmd==CMD_LIKE||cmd==CMD_UNLIKE){
  int i=-1;while((i=ListView_GetNextItem(table,i,LVNI_SELECTED))>=0){
   LVITEMW t={0};t.mask=LVIF_PARAM;t.iItem=i;ListView_GetItem(table,&t);
   wchar_t args[60];swprintf(args,60,L"%d\t%lld",cmd==CMD_LIKE,(long long)t.lParam);sendLine(L"LIKE",generation,args);
  }
 }
}
static HWND control(HWND p,const wchar_t *cls,const wchar_t *label,DWORD style,int id){
 HWND w=CreateWindowExW(0,cls,label,WS_CHILD|WS_VISIBLE|style,0,0,20,20,p,(HMENU)(INT_PTR)id,plugin.dll,NULL);
 SendMessageW(w,WM_SETFONT,(WPARAM)GetStockObject(DEFAULT_GUI_FONT),TRUE);return w;
}

typedef struct {
 HINSTANCE instance;
 int resource, index;
 void *filter;
 int width, height;
} TreeImage;

static int scaled(HWND w,int pixels){
 typedef UINT (WINAPI *DpiForWindow)(HWND);
 DpiForWindow dpi=(DpiForWindow)GetProcAddress(GetModuleHandleW(L"user32.dll"),"GetDpiForWindow");
 return MulDiv(pixels,dpi?dpi(w):96,96);
}

static void layout(HWND w){
 RECT frame;GetClientRect(w,&frame);
 int width=frame.right,height=frame.bottom,gap=scaled(w,8),head=scaled(w,32);
 int button=scaled(w,72),line=scaled(w,23),classic=nativeOnly?0:scaled(w,57),wave=scaled(w,93),like=scaled(w,140);
 MoveWindow(GetDlgItem(w,IDC_SECTION_ICON),gap,scaled(w,8),scaled(w,16),scaled(w,16),TRUE);
 MoveWindow(GetDlgItem(w,IDC_HEADING),scaled(w,30),scaled(w,7),max(0,width-wave-(signedIn?0:button)-scaled(w,53)),line,TRUE);
 HWND login=GetDlgItem(w,CMD_LOGIN);
 MoveWindow(login,max(0,width-button-gap),scaled(w,4),button,line,TRUE);
 ShowWindow(login,signedIn?SW_HIDE:SW_SHOW);
 MoveWindow(GetDlgItem(w,CMD_WAVE),max(0,width-wave-gap-(signedIn?0:button+gap)),scaled(w,4),wave,line,TRUE);
 HWND search=GetDlgItem(w,CMD_SEARCH);
 BOOL hasTable=section!=0;
 ShowWindow(query,hasTable?SW_SHOW:SW_HIDE);
 ShowWindow(search,hasTable?SW_SHOW:SW_HIDE);
 ShowWindow(table,hasTable?SW_SHOW:SW_HIDE);
 int tableTop=head+line+gap;
 if(hasTable){
  MoveWindow(query,gap,head,max(1,width-button-3*gap),line,TRUE);
  MoveWindow(search,max(0,width-button-gap),head,button,line,TRUE);
  MoveWindow(table,gap,tableTop,max(1,width-2*gap),max(1,height-tableTop-line-gap),TRUE);
  int usable=max(40,width-2*gap-scaled(w,21));
  int length=scaled(w,62), name=max(scaled(w,100),(usable-length)*42/100);
  int artist=max(scaled(w,72),(usable-length-name)/2);
  ListView_SetColumnWidth(table,0,name);ListView_SetColumnWidth(table,1,artist);
  ListView_SetColumnWidth(table,2,max(scaled(w,72),usable-length-name-artist));
  ListView_SetColumnWidth(table,3,length);
 }
 int footer=max(0,height-line-scaled(w,2));
 MoveWindow(notice,gap,hasTable?footer:head+gap,
  max(1,width-(hasTable?classic+like+4*gap:2*gap)),
  hasTable?line:max(24,height-head-2*line),TRUE);
 MoveWindow(GetDlgItem(w,CMD_LIKE_CURRENT),max(0,width-classic-like-(nativeOnly?gap:2*gap)),footer,like,line,TRUE);
 if(!nativeOnly)MoveWindow(GetDlgItem(w,CMD_CLASSIC),max(0,width-classic-gap),footer,classic,line,TRUE);
}

static LRESULT CALLBACK queryProc(HWND edit,UINT msg,WPARAM key,LPARAM data,UINT_PTR id,DWORD_PTR ref){
 if(msg==WM_KEYDOWN&&key==VK_RETURN){fetch();return 0;}
 if(msg==WM_CHAR&&key==VK_RETURN)return 0;
 return DefSubclassProc(edit,msg,key,data);
}

static LRESULT CALLBACK viewProc(HWND w,UINT msg,WPARAM wp,LPARAM lp){
 switch(msg){
 case WM_CREATE:{
  view=w;
  HWND icon=control(w,L"STATIC",L"",SS_BITMAP,IDC_SECTION_ICON);
  sectionIcon=LoadBitmapW(plugin.dll,MAKEINTRESOURCEW(200+section));
  SendMessageW(icon,STM_SETIMAGE,IMAGE_BITMAP,(LPARAM)sectionIcon);
  HWND heading=control(w,L"STATIC",sections[section],SS_LEFTNOWORDWRAP|SS_ENDELLIPSIS,IDC_HEADING);
  LOGFONTW font={0};
  GetObjectW(GetStockObject(DEFAULT_GUI_FONT),sizeof(font),&font);
  font.lfWeight=FW_BOLD;
  headingFont=CreateFontIndirectW(&font);
  if(headingFont)SendMessageW(heading,WM_SETFONT,(WPARAM)headingFont,TRUE);
  query=control(w,L"EDIT",L"",WS_BORDER|ES_AUTOHSCROLL|WS_TABSTOP,IDC_QUERY);
  SendMessageW(query,EM_SETCUEBANNER,TRUE,(LPARAM)(section==6?L"Название трека или исполнитель":L"Фильтр по списку"));
  SetWindowSubclass(query,queryProc,1,0);
  control(w,L"BUTTON",section==6?L"Найти":L"Фильтр",WS_TABSTOP,CMD_SEARCH);
  control(w,L"BUTTON",L"Моя волна",WS_TABSTOP,CMD_WAVE);
  control(w,L"BUTTON",L"Войти",WS_TABSTOP,CMD_LOGIN);
  control(w,L"BUTTON",L"♥ В «Мне нравится»",WS_TABSTOP,CMD_LIKE_CURRENT);
  if(!nativeOnly)control(w,L"BUTTON",L"Classic",WS_TABSTOP,CMD_CLASSIC);
  table=control(w,WC_LISTVIEWW,L"",LVS_REPORT|LVS_SHOWSELALWAYS|WS_TABSTOP,IDC_TABLE);
  ListView_SetExtendedListViewStyle(table,LVS_EX_FULLROWSELECT|LVS_EX_DOUBLEBUFFER|LVS_EX_LABELTIP);
  const wchar_t *names[]={L"Название",L"Исполнитель",L"Альбом",L"Время"};
  for(int i=0;i<4;i++){LVCOLUMNW col={0};col.mask=LVCF_TEXT|LVCF_WIDTH;col.pszText=(wchar_t*)names[i];col.cx=100;ListView_InsertColumn(table,i,&col);}
  skin=ml((WPARAM)table,0x500);
  notice=control(w,L"STATIC",L"",SS_LEFT,IDC_NOTICE);
  layout(w);fetch();return 0;}
 case WM_SIZE:if(notice)layout(w);return 0;
 case WM_NOTIFY:{
  NMHDR *hdr=(NMHDR*)lp;
  if(hdr->hwndFrom==table&&hdr->code==NM_DBLCLK){
   int row=((NMITEMACTIVATE*)lp)->iItem;
   if(row>=0){
    LVITEMW item={0};item.mask=LVIF_PARAM;item.iItem=row;
    if(ListView_GetItem(table,&item)){
     wchar_t index[32];swprintf(index,32,L"%lld",(long long)item.lParam);
     sendLine(L"PLAY_FROM",generation,index);
    }
   }
   return 0;
  }
  if(hdr->hwndFrom==table&&hdr->code==LVN_COLUMNCLICK){wchar_t col[10];swprintf(col,10,L"%d",((NMLISTVIEW*)lp)->iSubItem);sendLine(L"SORT",generation,col);return 0;}
  break;}
 case WM_CONTEXTMENU:if((HWND)wp==table){
  HMENU m=CreatePopupMenu();AppendMenuW(m,0,CMD_PLAY,L"Воспроизвести / открыть");AppendMenuW(m,0,CMD_QUEUE,L"Добавить в очередь");
  AppendMenuW(m,0,CMD_LIKE,L"Добавить в «Мне нравится»");AppendMenuW(m,0,CMD_UNLIKE,L"Удалить из «Мне нравится»");
  command(TrackPopupMenu(m,TPM_RETURNCMD|TPM_RIGHTBUTTON,(short)LOWORD(lp),(short)HIWORD(lp),0,w,NULL));DestroyMenu(m);return 0;}break;
 case WM_COMMAND:if(HIWORD(wp)==BN_CLICKED)command(LOWORD(wp));return 0;
 case WM_DESTROY:if(w==view){if(skin)ml(skin,0x501);skin=0;view=NULL;table=NULL;notice=NULL;generation++;}
 break;
 case WM_NCDESTROY:if(headingFont){DeleteObject(headingFont);headingFont=NULL;}if(sectionIcon){DeleteObject(sectionIcon);sectionIcon=NULL;}break;
 }
 return DefWindowProcW(w,msg,wp,lp);
}
static wchar_t *field(wchar_t **p){wchar_t *v=*p,*end=wcschr(v,L'\t');if(end){*end=0;*p=end+1;}else *p=v+wcslen(v);return v;}
static LRESULT CALLBACK dispatchProc(HWND w,UINT msg,WPARAM wp,LPARAM lp){
 if(msg==WM_TIMER&&wp==1){
  KillTimer(w,1);
  for(int i=0;i<8;i++){
   if(i==1)continue; // My Wave is a playback button in the header.
   TreeImage image={plugin.dll,220+i,-1,(void*)1,0,0};
   int tag=(int)ml((WPARAM)&image,0x140);
   TreeItem item={sizeof(item),0,i?nodes[0]:0,sections[i],0,i==0,tag};
   ml((WPARAM)&item,0x133);nodes[i]=(int)item.id;
  }
  if(nodes[0])ml(ml(nodes[0],0x120),0x128);
  return 0;
 }
 if(msg!=WM_APP+1)return DefWindowProcW(w,msg,wp,lp);
 wchar_t *data=(wchar_t*)lp,*p=data,*op=field(&p);int seq=_wtoi(field(&p));
 if(!wcscmp(op,L"QUEUE_RESET")){
  SendMessageW(plugin.winamp,WM_COMMAND,40047,0);
  wa(0,101);
  clearTitles();
 }else if(!wcscmp(op,L"QUEUE_ITEM")){
  const wchar_t *url=field(&p),*title=field(&p);
  AudioFile audio={url,title,L"mp3",_wtoi(p)};
  rememberTitle(&audio);
  wa((WPARAM)&audio,1100);
 }else if(!wcscmp(op,L"QUEUE_START")){
  wa(_wtoi(p),121);
  SendMessageW(plugin.winamp,WM_COMMAND,40045,0);
 }else if(!wcscmp(op,L"SKIP_FAILED")){
  const wchar_t *current=(const wchar_t*)wa(wa(0,125),214);
  if(current&&!wcscmp(current,p))SendMessageW(plugin.winamp,WM_COMMAND,40048,0);
 }else if(!wcscmp(op,L"SIGNED_IN")&&view)fetch();
 else if(!wcscmp(op,L"EXIT"))PostMessageW(plugin.winamp,WM_CLOSE,0,0);
 else if(!wcscmp(op,L"STATUS")){
  wchar_t state[2150];int position=(int)wa(0,125);
  const wchar_t *url=(const wchar_t*)wa(position,214);
  swprintf(state,2150,L"%lld\t%lld\t%d\t%.2000ls",(long long)wa(0,104),(long long)wa(0,124),position,url?url:L"");
  sendLine(L"STATUS",seq,state);
 }
 else if(view&&seq==generation){
  if(!wcscmp(op,L"ACCOUNT")){signedIn=_wtoi(p)!=0;layout(view);}
  if(!wcscmp(op,L"MSG"))SetWindowTextW(notice,p);
  if(!wcscmp(op,L"CLEAR"))ListView_DeleteAllItems(table);
  if(!wcscmp(op,L"ROW")){LVITEMW item={0};item.mask=LVIF_TEXT|LVIF_PARAM;item.iItem=ListView_GetItemCount(table);
   item.lParam=_wtoi(field(&p));item.pszText=field(&p);int row=ListView_InsertItem(table,&item);
   for(int i=1;i<=3;i++){wchar_t *text=field(&p);ListView_SetItemText(table,row,i,text);}
  }
 }
 free(data);return 0;
}
static int init(void){
 wchar_t mode[8]={0};GetEnvironmentVariableW(L"YAAMP_NATIVE_ONLY",mode,8);
 nativeOnly=!wcscmp(mode,L"1");
 wchar_t pipeName[256];if(!GetEnvironmentVariableW(L"YAAMP_LIBRARY_PIPE",pipeName,256))return 1;
 pipeHandle=CreateFileW(pipeName,GENERIC_READ|GENERIC_WRITE,0,NULL,OPEN_EXISTING,FILE_FLAG_OVERLAPPED,NULL);if(pipeHandle==INVALID_HANDLE_VALUE)return 1;
 WNDCLASSW c={0};c.hInstance=plugin.dll;c.lpszClassName=L"YaampPipeDispatch";c.lpfnWndProc=dispatchProc;RegisterClassW(&c);
 dispatcher=CreateWindowW(c.lpszClassName,L"",0,0,0,0,0,HWND_MESSAGE,NULL,plugin.dll,NULL);
 c.lpszClassName=L"YaampMusicLibrary";c.lpfnWndProc=viewProc;c.hbrBackground=(HBRUSH)(COLOR_BTNFACE+1);c.hCursor=LoadCursor(NULL,IDC_ARROW);RegisterClassW(&c);
 thread=CreateThread(NULL,0,receive,NULL,0,NULL);
 SetWindowSubclass(plugin.winamp,playerProc,1,0);
 sendLine(L"READY",0,L"");SetTimer(dispatcher,1,1000,NULL);return 0;
}
static void quit(void){RemoveWindowSubclass(plugin.winamp,playerProc,1);clearTitles();if(thread){CancelIoEx(pipeHandle,NULL);WaitForSingleObject(thread,3000);CloseHandle(pipeHandle);CloseHandle(thread);}
 if(dispatcher)DestroyWindow(dispatcher);UnregisterClassW(L"YaampMusicLibrary",plugin.dll);UnregisterClassW(L"YaampPipeDispatch",plugin.dll);}
static INT_PTR message(int msg,INT_PTR a,INT_PTR b,INT_PTR c){
 if(msg==0x100)for(int i=0;i<8;i++)if(nodes[i]&&a==nodes[i]){section=i;return (INT_PTR)CreateWindowW(L"YaampMusicLibrary",L"",WS_CHILD|WS_VISIBLE|WS_CLIPCHILDREN,0,0,300,200,(HWND)b,NULL,plugin.dll,NULL);}
 return 0;
}
static Plugin plugin={0x17,L"Yaamp Modern – Яндекс Музыка",init,quit,message};
__declspec(dllexport) Plugin *winampGetMediaLibraryPlugin(void){return &plugin;}
