const express=require("express");
const router=express.Router();
const auth=require("./auth");
const c=require("../services/commerce");
function user(req,res,next){req.user=auth.authenticatedUser(req);if(!req.user)return res.status(401).json({success:false,error:"Please log in."});next();}
function persist(u){const rows=auth.readUsers();const i=rows.findIndex(x=>x.id===u.id);if(i>=0){rows[i]=u;auth.writeUsers(rows);}}
router.post("/eval/token",(req,res)=>{try{const {diet="veg",allergens=[],city="",budget=null}=req.body||{};const allowed=["veg","jain","eggetarian","non-veg","nonveg"];const allowedAllergens=["peanut","tree_nut","dairy","gluten","soy","egg","shellfish"];const normalizedAllergens=Array.isArray(allergens)?[...new Set(allergens.map(value=>String(value).toLowerCase().replace(/[\s-]/g,"_")))]:null;if(!allowed.includes(String(diet).toLowerCase()))return res.status(400).json({error:"Invalid diet"});if(!normalizedAllergens||normalizedAllergens.some(value=>!allowedAllergens.includes(value)))return res.status(400).json({error:"Invalid allergens"});if(budget!=null&&(!Number.isFinite(Number(budget))||Number(budget)<=0))return res.status(400).json({error:"Invalid budget"});const users=auth.readUsers();const crypto=require("crypto");const id=crypto.randomUUID();const profile={diet:String(diet).toLowerCase()==="non-veg"?"nonveg":String(diet).toLowerCase(),allergens:normalizedAllergens,city:String(city).slice(0,100),budget:budget==null?null:Number(budget),address:""};const record={id,name:"Evaluation User",email:`eval-${id}@local.test`,salt:"",passwordHash:"",profile,createdAt:new Date().toISOString()};users.push(record);auth.writeUsers(users);const token=auth.createSession(id);res.json({token});}catch(e){res.status(400).json({error:e.message});}});
router.get("/restaurants",user,(req,res)=>res.json({restaurants:c.searchRestaurants(req.user,req.query)}));
router.get("/restaurants/:id/menu",user,(req,res)=>{try{res.json(c.getMenu(req.user,req.params.id,req.query));}catch(e){res.status(404).json({error:e.message});}});
router.get("/cart",user,(req,res)=>res.json(c.cart(req.user)));
router.post("/cart/items",user,(req,res)=>{try{const out=c.addToCart(req.user,req.body);persist(req.user);res.json(out);}catch(e){res.status(400).json({error:e.message});}});
router.put("/cart/items/:dishId",user,(req,res)=>{try{const out=c.setQuantity(req.user,req.params.dishId,req.body.qty);persist(req.user);res.json(out);}catch(e){res.status(400).json({error:e.message});}});
router.post("/cart/preview",user,(req,res)=>{try{const out=c.preview(req.user);persist(req.user);res.json(out);}catch(e){res.status(400).json({error:e.message});}});
router.post("/place",user,(req,res)=>{try{const order=c.place(req.user,req.body);persist(req.user);res.status(201).json({order});}catch(e){res.status(400).json({error:e.message});}});
router.get("/orders",user,(req,res)=>res.json({orders:c.history(req.user)}));
router.get("/orders/:id",user,(req,res)=>{try{res.json(c.track(req.user,req.params.id));}catch(e){res.status(404).json({error:e.message});}});
router.post("/orders/:id/cancel",user,(req,res)=>{try{res.json(c.cancel(req.user,req.params.id));}catch(e){res.status(400).json({error:e.message});}});
module.exports=router;
