// Press Shift+Alt+F to format this file. The spell checker flags misspeled words in comments and strings too.
function greet(name,greeting){
if(!name){return "Hello, stranger"}
    const message=greeting+", "+name+"!"
        return message
}
const people=[{name:"Ann",age:31},{name:"Ben",age:27}]
people.forEach((p)=>{
console.log(greet(p.name,"Welcom"))
})
