import path from 'path'; 

function request(path, options) 
{
  const url = `/api/v1/${path}`;
  const token = process.env.API_KEY;
  const header = {"Authorization" : `Bearer ${token}`};
  fetch(url, {method: "GET", headers: header, options}).then(response => response.json().then(console.log)).catch(console.error); 
}

// draw comment pins
export async function draw(versionId)
{
    const url = request(`versions/:${versionId}/comments`, null);
    const response = await fetch(url, {method: "GET"});
    const task = await response.json();
  
}
