import unittest, tempfile
from pathlib import Path
from agent import scheduled_memory as m
from agent import agent_plans as p

class AgentPlanTest(unittest.TestCase):
    def test_skills_named_memory_and_outbox(self):
        with tempfile.TemporaryDirectory() as tmp:
            resolve=lambda name: Path(tmp)/name
            m.initialize(resolve)
            def write(name,a,key):
                m.outbox_submit(resolve,key,p.encode(name,a),internal_plan=True)
                self.assertTrue(m.outbox_process_one(resolve))
                return m.plan_operation_status(resolve,key)
            self.assertEqual(write("skill_create",{"name":"Research","content":"# Method"},"skill.1")["state"],"committed")
            i=m.plan_read(resolve,"skill_list",{})["items"][0]["id"]
            self.assertEqual(write("skill_update",{"id":i,"expected_version":1,"content":"# New"},"skill.2")["state"],"committed")
            self.assertEqual(m.plan_read(resolve,"skill_read",{"id":i,"version":1})["skill"]["content"],"# Method")
            self.assertEqual(write("memory_set",{"key":"checkpoint","content":"first","expected_version":0},"mem.1")["state"],"committed")
            self.assertEqual(write("memory_set",{"key":"checkpoint","content":"second","expected_version":1},"mem.2")["state"],"committed")
            self.assertEqual(m.plan_read(resolve,"memory_get",{"key":"checkpoint"})["content"],"second")
            self.assertEqual(write("memory_set",{"key":"checkpoint","content":"stale","expected_version":1},"mem.3")["state"],"failed_permanent")
            with self.assertRaises(m.MemoryOperationError): p.encode("plan_edit",{})
            with self.assertRaises(m.MemoryOperationError): m.db_query(resolve,"SELECT * FROM _rt_internal_named_memory")
