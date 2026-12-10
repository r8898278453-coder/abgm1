import type {Pool,PoolConnection} from 'mysql2/promise';

/** Owns the connection and transaction lifecycle; explicit commit points remain with existing owners. */
export async function withSqlTransactionConnection<T>(pool:Pick<Pool,'getConnection'>,work:(connection:PoolConnection)=>Promise<T>,recoverAfterRollback?:(connection:PoolConnection,error:unknown)=>Promise<T>):Promise<T>{
 return withSqlConnection(pool,async connection=>{
  try{await connection.beginTransaction();return await work(connection);}
  catch(error){await connection.rollback();if(recoverAfterRollback)return await recoverAfterRollback(connection,error);throw error;}
 });
}
/** For ordinary single-commit operations, commit only after the work succeeds. No automatic retries. */
export function withSqlTransaction<T>(pool:Pick<Pool,'getConnection'>,work:(connection:PoolConnection)=>Promise<T>):Promise<T>{
 return withSqlTransactionConnection(pool,async connection=>{const result=await work(connection);await connection.commit();return result;});
}

/** Retain a connection across caller-owned transaction or advisory-lock phases. */
export async function withSqlConnection<T>(pool:Pick<Pool,'getConnection'>,work:(connection:PoolConnection)=>Promise<T>):Promise<T>{
 const connection=await pool.getConnection();
 try{return await work(connection);}finally{connection.release();}
}
