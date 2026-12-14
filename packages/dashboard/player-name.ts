// The game renders each account underscore as a space. Removing separators would join distinct players.
export const playerKey=(name:string)=>name.toLowerCase().replace(/[ \u00a0]/g,'_');

export function fleetDisplayNames(names:Iterable<string>) {
    const aliases=new Map<string,string>();
    for(const name of names)if(name.includes('_'))aliases.set(playerKey(name),name);
    return aliases;
}

export function nameplateNames(names:string[]) {
    return [...new Set([...names,...names.filter(n=>n.includes('_')).map(n=>n.replaceAll('_',' '))])];
}
